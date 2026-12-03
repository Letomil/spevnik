"use strict";
// Ladička: mikrofón → výška tónu (algoritmus YIN) → odchýlka v centoch od cieľovej struny.
// Testovací režim bez mikrofónu: ladicka.html?test=82.41 (frekvencia v Hz).

const TUNINGS = [
  { group: "Gitara", id: "g-std", name: "Štandard", notes: ["E2", "A2", "D3", "G3", "B3", "E4"] },
  { group: "Gitara", id: "g-dropd", name: "Drop D", notes: ["D2", "A2", "D3", "G3", "B3", "E4"] },
  { group: "Gitara", id: "g-half", name: "O poltón nižšie", notes: ["Eb2", "Ab2", "Db3", "Gb3", "Bb3", "Eb4"] },
  { group: "Gitara", id: "g-dstd", name: "O celý tón nižšie", notes: ["D2", "G2", "C3", "F3", "A3", "D4"] },
  { group: "Gitara", id: "g-dropc", name: "Drop C", notes: ["C2", "G2", "C3", "F3", "A3", "D4"] },
  { group: "Gitara", id: "g-openg", name: "Open G", notes: ["D2", "G2", "D3", "G3", "B3", "D4"] },
  { group: "Gitara", id: "g-opend", name: "Open D", notes: ["D2", "A2", "D3", "F#3", "A3", "D4"] },
  { group: "Gitara", id: "g-opene", name: "Open E", notes: ["E2", "B2", "E3", "G#3", "B3", "E4"] },
  { group: "Gitara", id: "g-dadgad", name: "DADGAD", notes: ["D2", "A2", "D3", "G3", "A3", "D4"] },
  { group: "Ukulele", id: "u-std", name: "Štandard (vysoké G)", notes: ["G4", "C4", "E4", "A4"] },
  { group: "Ukulele", id: "u-lowg", name: "Nízke G", notes: ["G3", "C4", "E4", "A4"] },
  { group: "Ukulele", id: "u-d", name: "D ladenie", notes: ["A4", "D4", "F#4", "B4"] },
  { group: "Ukulele", id: "u-bari", name: "Barytón", notes: ["D3", "G3", "B3", "E4"] },
  { group: "Basgitara", id: "b-std", name: "Štandard 4 struny", notes: ["E1", "A1", "D2", "G2"] },
  { group: "Iné", id: "chroma", name: "Chromatická (každý tón)", notes: null },
];

const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const FMIN = 38, FMAX = 1100; // rozsah detekcie v Hz (basa E1 … nad A5)
const IN_TUNE = 4; // ± centov = naladené

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function parseNote(n) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(n);
  const acc = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
  return { midi: 12 * (+m[3] + 1) + LETTER[m[1]] + acc, name: m[1] + m[2], octave: +m[3] };
}

const st = {
  tuning: null, strings: null, a4: 440,
  running: false, lock: null, target: null,
  freq: 0, cents: 0, shown: 0, lastHeard: 0, hist: [], okSince: 0, tuned: new Set(),
};
let ac = null, analyser = null, source = null, stream = null, buf = null, work = null, yinBuf = null, raf = 0, wakeLock = null;

function load() {
  try { return JSON.parse(localStorage.getItem("tuner")) || {}; } catch { return {}; }
}
function save() {
  try { localStorage.setItem("tuner", JSON.stringify({ id: st.tuning.id, a4: st.a4 })); } catch { /* nevadí */ }
}

// ---------- detekcia výšky tónu (YIN) ----------
function detect(raw, srIn) {
  const step = srIn > 30000 ? 2 : 1; // 48 kHz → 24 kHz: 4× menej výpočtov, presnosť stačí
  const sr = srIn / step, n = Math.floor(raw.length / step);
  let rms = 0;
  for (let i = 0; i < n; i++) {
    const v = step === 2 ? (raw[2 * i] + raw[2 * i + 1]) / 2 : raw[i];
    work[i] = v;
    rms += v * v;
  }
  if (Math.sqrt(rms / n) < 0.006) return null; // ticho

  const W = n >> 1, tauMax = Math.min(W - 1, Math.floor(sr / FMIN)), tauMin = Math.floor(sr / FMAX);
  const d = yinBuf;
  d[0] = 1;
  let run = 0;
  for (let t = 1; t <= tauMax; t++) {
    let s = 0;
    for (let i = 0; i < W; i++) { const df = work[i] - work[i + t]; s += df * df; }
    run += s;
    d[t] = run ? (s * t) / run : 1;
  }
  let tau = -1;
  for (let t = tauMin; t < tauMax; t++) {
    if (d[t] < 0.15) {
      while (t + 1 < tauMax && d[t + 1] < d[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 1) return null;
  const a = d[tau - 1], b = d[tau], c = d[tau + 1];
  const den = 2 * (2 * b - a - c);
  let T = (den ? tau + (c - a) / den : tau) * step; // perióda vo vzorkách plnej frekvencie
  if (step > 1) {
    // spresnenie na plnej vzorkovacej frekvencii okolo nájdenej periódy (inak chyba až 2 centy)
    const W2 = raw.length >> 1, t0 = Math.round(T), v = {};
    const diff = (t) => {
      let s = 0;
      for (let i = 0; i < W2; i++) { const x = raw[i] - raw[i + t]; s += x * x; }
      return s;
    };
    let best = t0;
    for (let t = t0 - 3; t <= t0 + 3; t++) { v[t] = diff(t); if (v[t] < v[best]) best = t; }
    const a2 = v[best - 1] ?? diff(best - 1), b2 = v[best], c2 = v[best + 1] ?? diff(best + 1);
    const den2 = a2 + c2 - 2 * b2;
    T = den2 > 0 ? best + (a2 - c2) / (2 * den2) : best;
  }
  return srIn / T;
}

function median(a) {
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1];
}

// ---------- vyhodnotenie ----------
function hear(f, now) {
  const m = 69 + 12 * Math.log2(f / st.a4); // MIDI číslo s desatinami
  let idx = null, midi;
  if (!st.strings) midi = Math.round(m);
  else if (st.lock != null) { idx = st.lock; midi = st.strings[idx].midi; }
  else {
    // najbližšia struna; pri malej zmene držíme tú istú (aby neskákala)
    const prev = st.target && st.target.idx;
    if (prev != null && Math.abs(m - st.strings[prev].midi) < 0.6) idx = prev;
    else idx = st.strings.reduce((best, s, i) => (Math.abs(m - s.midi) < Math.abs(m - st.strings[best].midi) ? i : best), 0);
    midi = st.strings[idx].midi;
  }
  if (!st.target || st.target.idx !== idx || st.target.midi !== midi) {
    st.target = { idx, midi };
    st.okSince = 0;
    markPegs();
  }
  st.freq = f;
  st.cents = (m - midi) * 100;
  st.lastHeard = now;

  if (Math.abs(st.cents) < IN_TUNE) {
    if (!st.okSince) st.okSince = now;
    if (idx != null && now - st.okSince > 700 && !st.tuned.has(idx)) { st.tuned.add(idx); markPegs(); }
  } else st.okSince = 0;
}

function frame() {
  analyser.getFloatTimeDomainData(buf);
  const now = performance.now();
  const f = detect(buf, ac.sampleRate);
  if (f) {
    st.hist.push(f);
    if (st.hist.length > 5) st.hist.shift();
    hear(median(st.hist), now);
  } else if (now - st.lastHeard > 250) st.hist.length = 0;
  draw(now);
  raf = requestAnimationFrame(frame);
}

// ---------- kreslenie ----------
const fmtCents = (c) => (c > 0 ? "+" : c < 0 ? "−" : "") + Math.abs(Math.round(c));

function noteLabel(midi) {
  const s = st.strings && st.target && st.target.idx != null ? st.strings[st.target.idx] : null;
  const name = s ? s.name : ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "Bb", "B"][((midi % 12) + 12) % 12];
  return { name: Chords.display(name), octave: Math.floor(midi / 12) - 1 };
}

function draw(now) {
  const active = st.running && st.target && now - st.lastHeard < 700;
  const goal = active ? clamp(st.cents, -50, 50) : 0;
  st.shown += (goal - st.shown) * 0.25;
  $("needle").setAttribute("transform", `rotate(${(st.shown * 1.2).toFixed(2)})`);

  const g = $("gauge"), c = st.cents, ac2 = Math.abs(c);
  const state = !active ? "idle" : ac2 < IN_TUNE ? "ok" : ac2 < 15 ? "near" : "far";
  if (g.dataset.state !== state) g.dataset.state = state;

  if (!st.running) return;
  if (!st.target) { $("tnInfo").textContent = "Zahraj strunu…"; return; }
  const lbl = noteLabel(st.target.midi);
  $("tnNote").textContent = lbl.name;
  $("tnOct").textContent = lbl.octave;
  if (!active) { $("tnInfo").textContent = "Zahraj strunu…"; return; }
  const semis = c / 100;
  $("tnInfo").textContent =
    ac2 < IN_TUNE ? "✓ Naladené" :
    ac2 > 60 ? (c < 0 ? `Veľmi nízko (${Math.abs(semis).toFixed(1)} poltónu) – pritiahni` : `Veľmi vysoko (${semis.toFixed(1)} poltónu) – povoľ`) :
    c < 0 ? "Nízko – pritiahni strunu" : "Vysoko – povoľ strunu";
  $("tnHz").textContent = `${st.freq.toFixed(1)} Hz · ${fmtCents(c)} centov`;
}

// stupnica ručičky: ±50 centov = ±60°
function gaugeSvg() {
  const R = 130, pt = (r, cents) => {
    const a = (cents * 1.2 * Math.PI) / 180;
    return [(r * Math.sin(a)).toFixed(1), (-r * Math.cos(a)).toFixed(1)];
  };
  const arc = (r, c0, c1) => { const [x0, y0] = pt(r, c0), [x1, y1] = pt(r, c1); return `M${x0} ${y0}A${r} ${r} 0 0 1 ${x1} ${y1}`; };
  let s = `<svg id="gauge" viewBox="-160 -152 320 172" role="img" aria-label="Odchýlka od správneho tónu">`;
  s += `<path d="${arc(R, -50, 50)}" class="g-arc"/>`;
  s += `<path d="${arc(R, -15, 15)}" class="g-near"/>`;
  s += `<path d="${arc(R, -IN_TUNE, IN_TUNE)}" class="g-ok"/>`;
  for (let c = -50; c <= 50; c += 5) {
    const long = c % 10 === 0, [x0, y0] = pt(R - (long ? 16 : 9), c), [x1, y1] = pt(R, c);
    s += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" class="g-tick${long ? " long" : ""}"/>`;
  }
  for (const c of [-50, -25, 25, 50]) {
    const [x, y] = pt(R + 14, c);
    s += `<text x="${x}" y="${y}" class="g-num">${c > 0 ? "+" : "−"}${Math.abs(c)}</text>`;
  }
  s += `<text x="-118" y="8" class="g-side">♭ nízko</text><text x="118" y="8" class="g-side">vysoko ♯</text>`;
  s += `<g id="needle"><line x1="0" y1="0" x2="0" y2="${-R + 6}" class="g-needle"/></g>`;
  s += `<circle r="9" class="g-pivot"/></svg>`;
  return s;
}

// Hlava nástroja: nízke struny vľavo (zdola nahor), vysoké vpravo (zhora nadol).
function headSvg() {
  const n = st.strings.length, k = Math.ceil(n / 2);
  const rowY = (j) => (k === 1 ? 110 : 40 + (j * 150) / (k - 1));
  const nutX = (i) => 122 + (i * 56) / (n - 1);
  let body = `<path d="M108 238 L96 30 Q96 8 118 8 L182 8 Q204 8 204 30 L192 238 Z" class="h-body"/>`;
  body += `<rect x="104" y="232" width="92" height="8" rx="2" class="h-nut"/>`;
  let strings = "", pegs = "";
  st.strings.forEach((s, i) => {
    const left = i < k, y = rowY(left ? k - 1 - i : i - k);
    const px = left ? 40 : 260, postX = left ? 122 : 178;
    strings += `<line x1="${postX}" y1="${y}" x2="${nutX(i)}" y2="236" class="h-str"/>`;
    pegs += `<g class="peg" data-i="${i}">
      <rect x="${left ? px : postX}" y="${y - 4}" width="${left ? postX - px : px - postX}" height="8" class="h-shaft"/>
      <circle cx="${postX}" cy="${y}" r="6" class="h-post"/>
      <circle cx="${px}" cy="${y}" r="27" class="h-peg"/>
      <text x="${px}" y="${y - 2}" class="h-name">${Chords.display(s.name)}</text>
      <text x="${px}" y="${y + 14}" class="h-oct">${s.octave}</text>
    </g>`;
  });
  return `<svg viewBox="0 0 300 250" role="img" aria-label="Struny nástroja">${body}${strings}${pegs}</svg>`;
}

function markPegs() {
  for (const p of document.querySelectorAll("#head .peg")) {
    const i = +p.dataset.i;
    p.classList.toggle("act", !!st.target && st.target.idx === i);
    p.classList.toggle("lock", st.lock === i);
    p.classList.toggle("ok", st.tuned.has(i));
  }
  $("tnAuto").classList.toggle("act", st.lock == null);
}

// ---------- referenčný tón (brnknutá struna, Karplus-Strong) ----------
function pluck(freq) {
  ensureAudio();
  const sr = ac.sampleRate, len = Math.floor(sr * 2.5), N = Math.max(2, Math.round(sr / freq - 0.5));
  const b = ac.createBuffer(1, len, sr), d = b.getChannelData(0);
  for (let i = 0; i < N; i++) d[i] = Math.random() * 2 - 1;
  for (let i = N; i < len; i++) d[i] = 0.996 * 0.5 * (d[i - N] + d[i - N + 1]);
  const src = ac.createBufferSource(), g = ac.createGain();
  g.gain.value = 0.5;
  src.buffer = b;
  src.connect(g).connect(ac.destination);
  src.start();
}

// ---------- ovládanie ----------
function ensureAudio() {
  if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
  if (ac.state === "suspended") ac.resume();
}

function setTuning(id) {
  st.tuning = TUNINGS.find((t) => t.id === id) || TUNINGS[0];
  st.strings = st.tuning.notes && st.tuning.notes.map(parseNote);
  st.lock = null; st.target = null; st.tuned.clear();
  $("tuning").value = st.tuning.id;
  $("head").innerHTML = st.strings ? headSvg() : '<p class="tn-chroma">Chromatický režim – ukáže najbližší tón, nech hráš čokoľvek.</p>';
  $("tnAuto").hidden = !st.strings;
  $("tnNote").textContent = "–";
  $("tnOct").textContent = "";
  markPegs();
  save();
}

function setA4(v) {
  st.a4 = clamp(v, 415, 466);
  $("a4").textContent = st.a4;
  save();
}

async function start() {
  ensureAudio();
  const test = parseFloat(new URLSearchParams(location.search).get("test"));
  try {
    if (test) {
      const o = ac.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = test;
      source = o;
      o.start();
    } else {
      if (!navigator.mediaDevices || !window.isSecureContext) throw new Error("insecure");
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      source = ac.createMediaStreamSource(stream);
    }
  } catch (e) {
    $("tnInfo").textContent = e.message === "insecure"
      ? "Mikrofón funguje len cez zabezpečené spojenie (https alebo localhost)."
      : "Bez prístupu k mikrofónu ladička nefunguje. Povoľ ho v prehliadači.";
    return;
  }
  analyser = ac.createAnalyser();
  analyser.fftSize = 4096;
  source.connect(analyser);
  buf = new Float32Array(analyser.fftSize);
  work = new Float32Array(analyser.fftSize);
  yinBuf = new Float32Array(analyser.fftSize);
  st.running = true;
  $("tnStart").textContent = "■ Zastaviť";
  $("tnStart").classList.add("on");
  $("tnInfo").textContent = "Zahraj strunu…";
  try { if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen"); } catch { /* nevadí */ }
  raf = requestAnimationFrame(frame);
}

function stop() {
  st.running = false;
  cancelAnimationFrame(raf);
  if (stream) stream.getTracks().forEach((t) => t.stop());
  if (source) { try { source.disconnect(); if (source.stop) source.stop(); } catch { /* už zastavené */ } }
  stream = source = null;
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  $("tnStart").textContent = "🎤 Spustiť ladičku";
  $("tnStart").classList.remove("on");
  $("tnInfo").textContent = "Ladička je vypnutá";
  st.target = null;
  markPegs();
  draw(performance.now());
}

function init() {
  try { Chords.setH((JSON.parse(localStorage.getItem("opts")) || {}).useH ?? true); } catch { Chords.setH(true); }
  $("gaugeBox").innerHTML = gaugeSvg();

  const sel = $("tuning");
  for (const group of [...new Set(TUNINGS.map((t) => t.group))]) {
    const og = document.createElement("optgroup");
    og.label = group;
    for (const t of TUNINGS.filter((x) => x.group === group)) {
      const notes = t.notes ? " – " + t.notes.map((n) => Chords.display(parseNote(n).name)).join(" ") : "";
      og.append(new Option(t.name + notes, t.id));
    }
    sel.append(og);
  }
  sel.addEventListener("change", () => setTuning(sel.value));

  const saved = load();
  setA4(saved.a4 || 440);
  setTuning(saved.id || "g-std");

  $("a4down").addEventListener("click", () => setA4(st.a4 - 1));
  $("a4up").addEventListener("click", () => setA4(st.a4 + 1));
  $("tnStart").addEventListener("click", () => (st.running ? stop() : start()));
  $("tnAuto").addEventListener("click", () => { st.lock = null; markPegs(); });
  $("head").addEventListener("click", (e) => {
    const p = e.target.closest(".peg");
    if (!p) return;
    const i = +p.dataset.i;
    st.lock = st.lock === i ? null : i; // druhé ťuknutie zamknutie zruší
    if (st.lock != null) st.target = { idx: i, midi: st.strings[i].midi };
    markPegs();
    pluck(st.a4 * 2 ** ((st.strings[i].midi - 69) / 12));
  });
}

init();
