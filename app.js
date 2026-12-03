"use strict";
// Spevník v taktoch – prototyp prehrávača.
// Pieseň = sekcie → riadky → takty; takt = mriežka slotov (doby × delenie doby).
// Pozícia prehrávania sa počíta v dobách od začiatku piesne (odpočet je pred nulou).
// Hodiny: metronóm (AudioContext), alebo nahrávka piesne – vtedy sa pozícia odvodzuje
// z času nahrávky cez zmerané časy dôb (song.timing.beats).

const ICON = { D: "↓", U: "↑", x: "×" };
const STRUM_CLASS = { D: "d", U: "u", x: "x" };
const COUNT_SUB = { 2: ["", "+"], 3: ["", "+", "a"], 4: ["", "e", "+", "a"] };
const LOOKAHEAD = 0.12; // s – ako ďaleko dopredu plánujeme zvuky

const $ = (id) => document.getElementById(id);
const mod = (a, n) => ((a % n) + n) % n;
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const st = {
  song: null, spb: 2, bpmeas: 4, spm: 8,
  measures: [], chordAt: [], strumAt: [], changes: [],
  totalBeats: 0, bpm: 80,
  playing: false, pos: 0, t0: 0, countInEnd: 0, nextSlot: 0,
  src: "metro", beatT: null, recRunning: false,
  timer: 0, raf: 0, curM: -1, scroll: false, nowCells: [], nowKey: null, nextTxt: null,
  opts: { click: true, strum: false, countIn: true, useH: true },
};

// Názov akordu na zobrazenie – podľa zápisu piesne (B/H) a zvoleného zobrazenia.
function chordLabel(raw) {
  const ch = raw && Chords.parse(raw, st.song.notation);
  return ch ? Chords.label(ch) : raw || "–";
}
let ac = null, noise = null, wakeLock = null;
const rec = new Audio(); // nahrávka piesne (ak ju pieseň má)
rec.preload = "auto";
rec.preservesPitch = true; // spomalenie bez zmeny výšky tónu

// ---------- úložisko (nepovinné, môže zlyhať) ----------
function load(key, def) {
  try { const v = localStorage.getItem(key); return v == null ? def : JSON.parse(v); } catch { return def; }
}
function save(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* nevadí */ }
}

// ---------- stavba notového listu ----------
function slotChords(c) {
  const out = new Array(st.spm).fill(null);
  if (c == null) return out;
  if (typeof c === "string") c = [c];
  const step = c.length === st.spm ? 1 : st.spb; // pole na sloty, inak na doby
  c.forEach((name, i) => { if (name) out[i * step] = name; });
  return out;
}

function resolveStrum(p) {
  const pat = (st.song.patterns && st.song.patterns[p]) || p || "";
  return pat.padEnd(st.spm, ".").slice(0, st.spm);
}

function countLabel(s) {
  if (s % st.spb === 0) return String(s / st.spb + 1);
  return (COUNT_SUB[st.spb] || [])[s % st.spb] || "";
}

function build(song) {
  stop();
  st.song = song;
  st.spb = song.slotsPerBeat || 2;
  st.bpmeas = song.beatsPerMeasure || 4;
  st.spm = st.spb * st.bpmeas;
  st.bpm = load("bpm:" + song.id, song.bpm || 80);
  st.measures = []; st.chordAt = []; st.strumAt = []; st.changes = [];
  st.curM = -1; st.nowCells = []; st.nowKey = null; st.nextTxt = null;

  $("meta").textContent = [`${st.bpmeas}/4`, song.key && `tónina ${song.key}`, song.bpm && `originál ${song.bpm} BPM`]
    .filter(Boolean).join(" · ");
  const sheet = $("sheet");
  sheet.textContent = "";
  if (song.note) sheet.append(el("p", "note", song.note));

  let prev = null; // akord, ktorý práve znie
  for (const sec of song.sections) {
    const secEl = el("section", "section");
    if (sec.name) secEl.append(el("h2", null, sec.name));
    for (const line of sec.lines) {
      const lineEl = el("div", "line");
      for (const m of line) {
        const mi = st.measures.length;
        const chords = slotChords(m.chord);
        const strum = resolveStrum(m.strum ?? sec.strum ?? song.strum);
        const lyrics = m.lyrics || [];
        const mEl = el("div", "measure");
        mEl.style.setProperty("--slots", st.spm);
        const cols = Array.from({ length: st.spm }, () => []);
        const add = (s, cell) => {
          if (s % st.spb === 0 && s > 0) cell.classList.add("bs");
          cols[s].push(cell);
          mEl.append(cell);
        };

        // riadky mriežky: počítanie, akordy, brnkanie, text
        for (let s = 0; s < st.spm; s++) add(s, el("div", s % st.spb ? "cnt" : "cnt beat", countLabel(s)));
        for (let s = 0; s < st.spm; s++) {
          const name = chords[s];
          const cell = el("div", "chd");
          if (name && name !== prev) {
            cell.classList.add("chg");
            cell.append(el("span", null, chordLabel(name)));
            cell.dataset.chord = name;
            st.changes.push(mi * st.spm + s);
            prev = name;
          } else if (s === 0 && prev) {
            cell.classList.add("hold");
            cell.textContent = chordLabel(prev);
            cell.dataset.chord = prev;
          }
          st.chordAt.push(prev);
          add(s, cell);
        }
        for (let s = 0; s < st.spm; s++) {
          const c = strum[s];
          add(s, el("div", "str " + (STRUM_CLASS[c] || ""), ICON[c] || ""));
          st.strumAt.push(c);
        }
        for (let s = 0; s < st.spm; s++) add(s, el("div", "lyr", lyrics[s] || ""));

        mEl.addEventListener("click", (e) => {
          const chordCell = e.target.closest("[data-chord]");
          if (chordCell) showChord(chordCell.dataset.chord);
          else seek(mi);
        });
        st.measures.push({ el: mEl, cols });
        lineEl.append(mEl);
      }
      secEl.append(lineEl);
    }
    sheet.append(secEl);
  }

  st.totalBeats = st.measures.length * st.bpmeas;
  st.beatT = beatTimes(song);
  const srcs = st.beatT && song.audio ? song.audio : {};
  $("srcBox").hidden = !Object.keys(srcs).length;
  for (const o of $("srcSel").options) o.disabled = o.value !== "metro" && !srcs[o.value];
  const want = load("src:" + song.id, srcs.full ? "full" : "metro");
  setSrc(want === "metro" || srcs[want] ? want : "metro");
  const beats = $("beats");
  beats.textContent = "";
  for (let b = 0; b < st.bpmeas; b++) beats.append(el("span", b === 0 ? "one" : null, String(b + 1)));
  st.pos = 0;
  showTempo();
  render(0);
}

// ---------- zvuk ----------
const secPerBeat = () => 60 / st.bpm;
const recMode = () => st.src !== "metro";
const recRate = () => st.bpm / (st.song.bpm || st.bpm);
function beatNow() {
  if (!st.playing) return st.pos;
  return recMode() ? recBeat(rec.currentTime) : (ac.currentTime - st.t0) / secPerBeat();
}

// Časy dôb v nahrávke (+ koniec poslednej) – zo song.timing; bez nich nahrávka nejde.
function beatTimes(song) {
  const tm = song.timing;
  if (!tm || !tm.end) return null;
  if (tm.beats && tm.beats.length === st.totalBeats) return [...tm.beats, tm.end];
  const ms = tm.measureStarts;
  if (!ms || ms.length !== st.measures.length) return null;
  const out = [];
  ms.forEach((t0, i) => {
    const t1 = i + 1 < ms.length ? ms[i + 1] : tm.end;
    for (let b = 0; b < st.bpmeas; b++) out.push(t0 + ((t1 - t0) * b) / st.bpmeas);
  });
  return [...out, tm.end];
}

// čas v nahrávke (s) → pozícia v dobách; medzi dobami lineárne, mimo piesne podľa krajnej doby
function recBeat(t) {
  const B = st.beatT, n = B.length - 1;
  if (t < B[0]) return (t - B[0]) / (B[1] - B[0]);
  if (t >= B[n]) return n + (t - B[n]) / (B[n] - B[n - 1]);
  let lo = 0, hi = n;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (B[m] <= t) lo = m; else hi = m; }
  return lo + (t - B[lo]) / (B[lo + 1] - B[lo]);
}

// pozícia v dobách → čas v nahrávke (s)
function recTime(b) {
  const B = st.beatT, n = B.length - 1;
  const i = Math.max(0, Math.min(n - 1, Math.floor(b)));
  return B[i] + (b - i) * (B[i + 1] - B[i]);
}

function setSrc(v) {
  const was = st.playing;
  pause();
  st.src = v;
  $("srcSel").value = v;
  if (recMode()) {
    const url = st.song.audio[v];
    if (!rec.src.endsWith(url)) rec.src = url;
  } else rec.removeAttribute("src");
  save("src:" + st.song.id, v);
  setTempo(st.bpm); // obmedzenie tempa pre nahrávku
  if (was) play();
}

function ensureAudio() {
  if (!ac) {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    noise = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.2), ac.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ac.state === "suspended") ac.resume();
}

function click(t, accent) {
  const o = ac.createOscillator(), g = ac.createGain();
  o.frequency.value = accent ? 1600 : 1000;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  o.connect(g).connect(ac.destination);
  o.start(t);
  o.stop(t + 0.06);
}

function strumSound(t, dir) {
  if (dir !== "D" && dir !== "U") return;
  const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  src.buffer = noise;
  f.type = "bandpass";
  f.frequency.value = dir === "D" ? 900 : 2200;
  f.Q.value = 0.8;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(dir === "D" ? 0.6 : 0.35, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
  src.connect(f).connect(g).connect(ac.destination);
  src.start(t);
  src.stop(t + 0.16);
}

// Zvuky sa plánujú dopredu na hodiny AudioContextu – presnejšie ako časovače.
function schedule() {
  const until = ac.currentTime + LOOKAHEAD;
  const end = st.totalBeats * st.spb;
  const songStart = st.countInEnd * st.spb;
  if (recMode() && !st.recRunning) return; // nahrávka sa ešte rozbieha
  const slotTime = recMode()
    ? (g) => ac.currentTime + (recTime(g / st.spb) - rec.currentTime) / rec.playbackRate
    : (g) => st.t0 + (g / st.spb) * secPerBeat();
  for (;;) {
    const g = st.nextSlot;
    const t = slotTime(g);
    if (t > until || g >= end) break;
    st.nextSlot++;
    if (t < ac.currentTime - 0.02) continue;
    const at = Math.max(t, ac.currentTime); // tesne zmeškaný úder zahrať hneď
    if (g % st.spb === 0 && (st.opts.click || g < songStart)) click(at, mod(g / st.spb, st.bpmeas) === 0);
    if (st.opts.strum && g >= songStart) strumSound(at, st.strumAt[g]);
  }
}

// ---------- prehrávanie ----------
function play() {
  ensureAudio();
  let start = Math.floor(st.pos / st.bpmeas) * st.bpmeas; // vždy od začiatku taktu
  if (start >= st.totalBeats) start = 0;
  const lead = st.opts.countIn ? st.bpmeas : 0;
  st.countInEnd = start;
  st.nextSlot = (start - lead) * st.spb;
  if (recMode()) {
    st.recRunning = false;
    rec.playbackRate = recRate();
    rec.currentTime = Math.max(0, recTime(start - lead));
    rec.play().catch(() => {}); // chyba nahrávky → udalosť "error"
  } else st.t0 = ac.currentTime + 0.1 - (start - lead) * secPerBeat();
  st.playing = true;
  st.scroll = true; // pri štarte vždy ukázať aktuálny takt
  st.timer = setInterval(schedule, 25);
  schedule();
  st.raf = requestAnimationFrame(frame);
  setAwake(true);
  $("playBtn").textContent = "❚❚";
  $("playBtn").setAttribute("aria-label", "Pauza");
}

function pause() {
  if (!st.playing) return;
  st.pos = Math.max(beatNow(), st.countInEnd);
  st.playing = false;
  st.recRunning = false;
  rec.pause();
  clearInterval(st.timer);
  cancelAnimationFrame(st.raf);
  setAwake(false);
  $("playBtn").textContent = "▶";
  $("playBtn").setAttribute("aria-label", "Prehrať");
  render(st.pos);
}

function stop() {
  pause();
  st.pos = 0;
  if (st.measures.length) render(0);
}

function seek(mi) {
  const was = st.playing;
  pause();
  st.pos = mi * st.bpmeas;
  render(st.pos);
  if (was) play();
}

function frame() {
  const b = beatNow();
  if (b >= st.totalBeats) { stop(); return; }
  render(b);
  st.raf = requestAnimationFrame(frame);
}

function setTempo(v) {
  const b = st.playing ? beatNow() : 0;
  let lo = 30, hi = 220;
  if (recMode() && st.song.bpm) { lo = Math.round(st.song.bpm * 0.5); hi = Math.round(st.song.bpm * 1.5); }
  st.bpm = Math.max(lo, Math.min(hi, v));
  if (recMode()) rec.playbackRate = recRate();
  else if (st.playing) st.t0 = ac.currentTime - b * secPerBeat();
  save("bpm:" + st.song.id, st.bpm);
  showTempo();
}

function showTempo() {
  $("bpm").textContent = st.bpm;
  $("bpm").title = recMode() ? `nahrávka na ${Math.round(recRate() * 100)} %` : "";
}

async function setAwake(on) {
  try {
    if (on && "wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen");
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* displej necháme na systéme */ }
}

// ---------- vykreslenie stavu ----------
function beatsWord(n) { return n === 1 ? "dobu" : n < 5 ? "doby" : "dôb"; }

function render(b) {
  const counting = st.playing && b < st.countInEnd;
  const ci = $("countin");
  ci.hidden = !counting;
  if (counting) ci.textContent = mod(Math.floor(b), st.bpmeas) + 1;

  const last = st.totalBeats * st.spb - 1;
  const g = Math.max(0, Math.min(last, Math.floor((counting ? st.countInEnd : b) * st.spb + 1e-6)));
  const mi = Math.floor(g / st.spm), s = g % st.spm;
  const m = st.measures[mi];

  if (mi !== st.curM || st.scroll) {
    if (st.measures[st.curM]) st.measures[st.curM].el.classList.remove("active");
    m.el.classList.add("active");
    st.curM = mi;
    if (st.playing) { m.el.scrollIntoView({ block: "center", behavior: "smooth" }); st.scroll = false; }
  }

  const key = st.playing && !counting ? g : -1;
  if (key !== st.nowKey) {
    st.nowCells.forEach((c) => c.classList.remove("here"));
    st.nowCells = key < 0 ? [] : m.cols[s];
    st.nowCells.forEach((c) => c.classList.add("here"));
    st.nowKey = key;
  }

  const beatIdx = st.playing ? mod(Math.floor(b), st.bpmeas) : -1;
  [...$("beats").children].forEach((d, i) => d.classList.toggle("on", i === beatIdx));

  const cur = $("curChord"), curRaw = st.chordAt[g] || "";
  if (cur.dataset.chord !== curRaw || st.nextTxt == null) {
    cur.dataset.chord = curRaw;
    cur.textContent = chordLabel(curRaw);
  }
  const nxt = st.changes.find((c) => c > g);
  const left = nxt == null ? 0 : Math.max(1, Math.ceil(nxt / st.spb - b - 1e-6));
  const txt = nxt == null ? "" : `${st.chordAt[nxt]}|${left}`;
  if (txt !== st.nextTxt) {
    const ne = $("nextChord");
    if (nxt == null) ne.textContent = "";
    else {
      const nb = el("b", null, chordLabel(st.chordAt[nxt]));
      nb.dataset.chord = st.chordAt[nxt];
      ne.replaceChildren("ďalší ", nb, ` o ${left} ${beatsWord(left)}`);
    }
    ne.classList.toggle("soon", st.playing && left <= 1);
    st.nextTxt = txt;
  }
}

// ---------- prstoklad akordu ----------
function showChord(name) {
  if (!name) return;
  const ch = Chords.parse(name, st.song.notation);
  $("dlgName").textContent = chordLabel(name);
  $("dlgNotes").textContent = ch ? Chords.noteNames(ch).join(" · ") : "";
  $("dlgGuitar").innerHTML = ch ? Chords.guitarSvg(ch) : '<p class="nofit">Tento zápis akordu nepoznám.</p>';
  $("dlgPiano").innerHTML = ch ? Chords.pianoSvg(ch) : "";
  $("chordDlg").showModal();
}

// Po prepnutí B/H prepíše názvy akordov bez zastavenia prehrávania.
function relabelChords() {
  for (const cell of $("sheet").querySelectorAll("[data-chord]")) {
    (cell.firstElementChild || cell).textContent = chordLabel(cell.dataset.chord);
  }
  st.nextTxt = null;
  if (st.measures.length) render(beatNow());
}

// ---------- štart ----------
function init() {
  const songs = window.SONGS || [];
  const sel = $("songSel");
  songs.forEach((s, i) => sel.append(new Option(s.title + (s.artist ? " – " + s.artist : ""), i)));
  sel.addEventListener("change", () => build(songs[sel.value]));

  Object.assign(st.opts, load("opts", {}));
  Chords.setH(st.opts.useH);
  for (const [id, key] of [["optClick", "click"], ["optStrum", "strum"], ["optCount", "countIn"], ["optH", "useH"]]) {
    const cb = $(id);
    cb.checked = st.opts[key];
    cb.addEventListener("change", () => { st.opts[key] = cb.checked; save("opts", st.opts); });
  }
  $("optH").addEventListener("change", () => { Chords.setH(st.opts.useH); relabelChords(); });

  $("playBtn").addEventListener("click", () => (st.playing ? pause() : play()));
  $("srcSel").addEventListener("change", (e) => setSrc(e.target.value));
  rec.addEventListener("playing", () => { if (st.playing) st.recRunning = true; });
  rec.addEventListener("waiting", () => { st.recRunning = false; });
  rec.addEventListener("ended", () => { if (st.playing) stop(); });
  rec.addEventListener("error", () => {
    if (!recMode()) return;
    setSrc("metro");
    $("meta").textContent += " · nahrávka sa nenačítala";
  });
  $("curChord").addEventListener("click", () => showChord($("curChord").dataset.chord));
  $("nextChord").addEventListener("click", (e) => { if (e.target.dataset.chord) showChord(e.target.dataset.chord); });
  const dlg = $("chordDlg");
  $("dlgClose").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); }); // klik mimo okna
  $("slower").addEventListener("click", () => setTempo(st.bpm - 5));
  $("faster").addEventListener("click", () => setTempo(st.bpm + 5));
  document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && e.target === document.body) { e.preventDefault(); $("playBtn").click(); }
  });

  if (songs.length) build(songs[0]);
}

init();
