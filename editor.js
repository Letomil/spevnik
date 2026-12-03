"use strict";
// Editor piesne (modul Tvorba): oprava textu, posuny slabík a akordov o osminy, takty a časti,
// prehrávanie nahrávky od vybraného taktu, uloženie súboru piesne (File System Access API).
//
// Pracovný model: plochý zoznam taktov. Každý takt má pole akordov a pole slabík po slotoch (osminách);
// br = takt začína nový riadok, sec = takt začína novú časť (objekt s názvom a ďalšími vlastnosťami časti).
// Globálny slot g = index taktu × slotov v takte + slot v takte – posuny tak prechádzajú cez takty.

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const COUNT_SUB = { 2: ["", "+"], 3: ["", "+", "a"], 4: ["", "e", "+", "a"] };
const ROW = { chd: "chord", lyr: "lyr" };

const ed = {
  song: null, idx: 0, spb: 2, bpmeas: 4, spm: 8,
  M: [], timing: null,
  sel: null,            // { row: "chd" | "lyr", a, b } – globálne sloty, a ≤ b
  undo: [], redo: [], dirty: false, typing: false,
  cells: new Map(),     // "row:g" → bunka
  playing: false, raf: 0, here: [],
};
const rec = new Audio();
rec.preload = "auto";
rec.preservesPitch = true;

// ---------- úložisko ----------
function load(key, def) {
  try { const v = localStorage.getItem(key); return v == null ? def : JSON.parse(v); } catch { return def; }
}
function save(key, v) {
  try { if (v === undefined) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v)); }
  catch { /* nevadí */ }
}

// ---------- pieseň ↔ pracovný model ----------
function slotChords(c) {
  const out = new Array(ed.spm).fill("");
  if (c == null) return out;
  if (typeof c === "string") c = [c];
  const step = c.length === ed.spm ? 1 : ed.spb;
  c.forEach((name, i) => { if (name && i * step < ed.spm) out[i * step] = name; });
  return out;
}

function flatten(song) {
  const M = [];
  for (const sec of song.sections || []) {
    const { lines, ...secRest } = sec;
    (lines || []).forEach((line, li) => line.forEach((m, k) => {
      const { chord, lyrics, ...rest } = m;
      M.push({
        chord: slotChords(chord),
        lyr: Array.from({ length: ed.spm }, (_, i) => (lyrics && lyrics[i]) || ""),
        rest, br: k === 0, sec: li === 0 && k === 0 ? { ...secRest } : null,
      });
    }));
  }
  if (M.length) { M[0].br = true; M[0].sec = M[0].sec || {}; }
  return M;
}

function compactChord(c) {
  const at = c.map((x, i) => (x ? i : -1)).filter((i) => i >= 0);
  if (!at.length) return undefined;
  if (at.length === 1 && at[0] === 0) return c[0];
  if (at.every((i) => i % ed.spb === 0)) return Array.from({ length: ed.bpmeas }, (_, b) => c[b * ed.spb]);
  return c.slice();
}

function toSong() {
  const sections = [];
  let sec = null, line = null;
  for (const m of ed.M) {
    if (m.sec || !sec) { sec = { ...(m.sec || {}), lines: [] }; sections.push(sec); line = null; }
    if (m.br || !line) { line = []; sec.lines.push(line); }
    const out = { ...m.rest };
    const ch = compactChord(m.chord);
    if (ch !== undefined) out.chord = ch;
    out.lyrics = m.lyr.slice();
    line.push(out);
  }
  const song = { ...ed.song, sections };
  if (ed.timing) song.timing = ed.timing;
  return song;
}

function serialize(song) {
  return "// Upravené v editore Spevníka (tvorba.html).\n" +
    "window.SONGS = window.SONGS || [];\nwindow.SONGS.push(" + JSON.stringify(song, null, 1) + ");\n";
}

// ---------- prístup k slotom ----------
const nSlots = () => ed.M.length * ed.spm;
const mOf = (g) => Math.floor(g / ed.spm);
function get(row, g) { const m = ed.M[mOf(g)]; return m ? m[ROW[row]][g % ed.spm] : ""; }
function put(row, g, v) { ed.M[mOf(g)][ROW[row]][g % ed.spm] = v; }

function chordLabel(raw) {
  const ch = raw && Chords.parse(raw, ed.song.notation);
  return ch ? Chords.label(ch) : raw;
}

// ---------- späť / znova ----------
const snap = () => JSON.stringify({ M: ed.M, timing: ed.timing, sel: ed.sel });
function restore(s) { const o = JSON.parse(s); ed.M = o.M; ed.timing = o.timing; ed.sel = o.sel; }
function pushUndo() {
  ed.undo.push(snap());
  if (ed.undo.length > 200) ed.undo.shift();
  ed.redo = [];
}
function changed() {
  ed.dirty = true;
  save("draft:" + ed.song.id, toSong());
  render();
}
function undo() { if (!ed.undo.length) return; ed.redo.push(snap()); restore(ed.undo.pop()); changed(); }
function redo() { if (!ed.redo.length) return; ed.undo.push(snap()); restore(ed.redo.pop()); changed(); }

// ---------- vykreslenie ----------
function countLabel(s) {
  if (s % ed.spb === 0) return String(s / ed.spb + 1);
  return (COUNT_SUB[ed.spb] || [])[s % ed.spb] || "";
}

function render() {
  const sheet = $("sheet");
  const y = window.scrollY;
  sheet.textContent = "";
  ed.cells.clear();
  ed.here = [];
  if (ed.song.note) sheet.append(el("p", "note", ed.song.note));
  let secEl = null, lineEl = null, prev = null;
  ed.M.forEach((m, mi) => {
    if (m.sec || !secEl) {
      secEl = el("section", "section");
      const h = el("h2", null, (m.sec && m.sec.name) || "Bez názvu");
      h.addEventListener("click", () => renameSection(mi));
      secEl.append(h);
      sheet.append(secEl);
      lineEl = null;
    }
    if (m.br || !lineEl) { lineEl = el("div", "line"); secEl.append(lineEl); }
    const mEl = el("div", "measure");
    mEl.style.setProperty("--slots", ed.spm);
    mEl.dataset.m = mi;
    const add = (s, cell) => { if (s % ed.spb === 0 && s > 0) cell.classList.add("bs"); mEl.append(cell); };
    for (let s = 0; s < ed.spm; s++) add(s, el("div", s % ed.spb ? "cnt" : "cnt beat", countLabel(s)));
    for (let s = 0; s < ed.spm; s++) {
      const g = mi * ed.spm + s, name = m.chord[s];
      const cell = el("div", "chd");
      if (name) {
        cell.classList.add("chg");
        if (name === prev) cell.classList.add("rep");
        if (!Chords.parse(name, ed.song.notation)) cell.classList.add("bad");
        cell.append(el("span", null, chordLabel(name)));
        prev = name;
      } else if (s === 0 && prev) {
        cell.classList.add("hold");
        cell.textContent = chordLabel(prev);
      }
      cell.dataset.g = g; cell.dataset.row = "chd";
      ed.cells.set("chd:" + g, cell);
      add(s, cell);
    }
    for (let s = 0; s < ed.spm; s++) {
      const g = mi * ed.spm + s;
      const cell = el("div", "lyr", m.lyr[s]);
      cell.dataset.g = g; cell.dataset.row = "lyr";
      ed.cells.set("lyr:" + g, cell);
      add(s, cell);
    }
    lineEl.append(mEl);
  });
  window.scrollTo(0, y);
  showSel();
  tools();
}

function showSel() {
  for (const c of document.querySelectorAll(".ed-sheet .sel, .ed-sheet .measure.active")) c.classList.remove("sel", "active");
  if (!ed.sel) return;
  for (let g = ed.sel.a; g <= ed.sel.b; g++) {
    const c = ed.cells.get(ed.sel.row + ":" + g);
    if (c) c.classList.add("sel");
  }
  const mEl = ed.cells.get(ed.sel.row + ":" + ed.sel.a)?.parentElement;
  if (mEl) mEl.classList.add("active");
}

function reveal() {
  const c = ed.sel && ed.cells.get(ed.sel.row + ":" + ed.sel.b);
  if (c) c.scrollIntoView({ block: "nearest", inline: "nearest" });
}

// ---------- panel nástrojov ----------
function tools() {
  const s = ed.sel, one = s && s.a === s.b;
  const mi = s ? mOf(s.a) : -1, m = ed.M[mi];
  const txt = $("txt");
  $("selInfo").textContent = !s ? "Ťukni na slabiku alebo akord." :
    `Takt ${mi + 1}, ${s.row === "chd" ? "akord" : "text"}` + (one ? ` na ${countLabel(s.a % ed.spm)}` : ` · ${s.b - s.a + 1} osmín`);
  const editable = !!one;
  txt.hidden = !editable;
  if (editable && document.activeElement !== txt) txt.value = get(s.row, s.a);
  txt.placeholder = s && s.row === "chd" ? "akord, napr. Am" : "slabika";
  $("chordChips").hidden = !(s && s.row === "chd");
  for (const id of ["moveL", "moveR", "clearB"]) $(id).disabled = !s;
  $("splitB").hidden = $("joinB").hidden = !(s && s.row === "lyr");
  $("splitB").disabled = !(one && get("lyr", s.a).length > 1);
  $("joinB").disabled = !one;
  $("brB").disabled = !s || mi === 0 || !!m.sec;
  $("brB").textContent = m && m.br && mi > 0 ? "Zrušiť nový riadok" : "Nový riadok";
  $("secB").disabled = !s || mi === 0;
  $("secB").textContent = m && m.sec && mi > 0 ? "Zrušiť časť" : "Nová časť";
  $("delM").disabled = !s || ed.M.length < 2;
  $("addM").disabled = !s || !!ed.timing;
  $("addM").title = ed.timing ? "Pieseň je zladená s nahrávkou – takty určuje nahrávka" : "Vložiť prázdny takt za tento";
  $("undoB").disabled = !ed.undo.length;
  $("redoB").disabled = !ed.redo.length;
  $("playB").disabled = !hasRec();
  $("saveBtn").classList.toggle("clean", !ed.dirty);
  $("saveBtn").textContent = ed.dirty ? "Uložiť" : "Uložené";
}

function chordChips() {
  // akordy z piesne (podľa výskytu) + akordy tóniny
  const count = new Map();
  for (const m of ed.M) for (const c of m.chord) if (c) count.set(c, (count.get(c) || 0) + 1);
  const used = [...count].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const key = ed.song.key && Chords.parse(ed.song.key, ed.song.notation);
  const diat = [];
  if (key) {
    const minor = key.q === "m";
    const names = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
    if (ed.song.notation === "sk") { names[10] = "B"; names[11] = "H"; }
    const steps = minor ? [[0, "m"], [3, ""], [5, "m"], [7, "m"], [8, ""], [10, ""], [7, ""]]
                        : [[0, ""], [5, ""], [7, ""], [9, "m"], [2, "m"], [4, "m"], [7, "7"]];
    for (const [iv, q] of steps) diat.push(names[(key.root + iv) % 12] + q);
  }
  const box = $("chordChips");
  box.textContent = "";
  for (const c of [...new Set([...used, ...diat])].slice(0, 12)) {
    const b = el("button", null, chordLabel(c));
    b.addEventListener("click", () => setText(c, true));
    box.append(b);
  }
}

// ---------- výber ----------
function select(row, g, extend) {
  ed.caret = null;
  g = Math.max(0, Math.min(nSlots() - 1, g));
  if (extend && ed.sel && ed.sel.row === row) {
    const anchor = ed.sel.anchor ?? ed.sel.a;
    ed.sel = { row, a: Math.min(anchor, g), b: Math.max(anchor, g), anchor };
  } else ed.sel = { row, a: g, b: g, anchor: g };
  ed.typing = false;
  showSel();
  tools();
  $("txt").value = get(row, ed.sel.a); // aj keď je políčko práve aktívne (Enter → ďalšia slabika)
  reveal();
}

$("sheet").addEventListener("click", (e) => {
  const c = e.target.closest("[data-row]");
  if (!c) return;
  select(c.dataset.row, +c.dataset.g, e.shiftKey);
  if (ed.sel.a === ed.sel.b && matchMedia("(pointer: fine)").matches) $("txt").focus();
});

// ---------- úpravy ----------
function setText(v, fromChip) {
  const s = ed.sel;
  if (!s) return;
  if (!ed.typing || fromChip) { pushUndo(); ed.typing = !fromChip; }
  v = s.row === "chd" ? v.trim() : v;
  put(s.row, s.a, v);
  if (fromChip) $("txt").value = v;
  changed();
}

// Posun výberu o osminu; obsah za ním sa odsunie po najbližšie voľné miesto.
function move(dir) {
  const s = ed.sel;
  if (!s) return;
  const { row, a, b } = s;
  if (dir > 0) {
    let e = b + 1;
    while (e < nSlots() && get(row, e)) e++;
    if (e >= nSlots()) return flash();
    pushUndo();
    for (let g = e; g > a; g--) put(row, g, get(row, g - 1));
    put(row, a, "");
  } else {
    let e = a - 1;
    while (e >= 0 && get(row, e)) e--;
    if (e < 0) return flash();
    pushUndo();
    for (let g = e; g < b; g++) put(row, g, get(row, g + 1));
    put(row, b, "");
  }
  s.a += dir; s.b += dir; s.anchor = (s.anchor ?? s.a) + dir;
  ed.typing = false;
  changed();
  reveal();
}

// Vloží text na slot g; ak je obsadený, odsunie obsah doprava po najbližšie voľné miesto.
function insertAt(row, g, v) {
  let e = g;
  while (e < nSlots() && get(row, e)) e++;
  if (e >= nSlots()) return false;
  for (let k = e; k > g; k--) put(row, k, get(row, k - 1));
  put(row, g, v);
  return true;
}

function split() {
  const s = ed.sel, t = get("lyr", s.a);
  const txt = $("txt");
  let p = document.activeElement === txt || ed.caret != null ? (ed.caret ?? txt.selectionStart) : 0;
  if (!(p > 0 && p < t.length)) p = Math.ceil(t.length / 2);
  let first = t.slice(0, p), second = t.slice(p).trimStart();
  if (!/[-\s]$/.test(first)) first += "-";
  let e = s.a + 1;
  while (e < nSlots() && get("lyr", e)) e++;
  if (e >= nSlots()) return flash();
  pushUndo();
  put("lyr", s.a, first.trimEnd());
  insertAt("lyr", s.a + 1, second);
  ed.caret = null;
  ed.typing = false;
  changed();
}

function join() {
  const s = ed.sel;
  let n = s.a + 1;
  while (n < nSlots() && !get("lyr", n)) n++;
  if (n >= nSlots()) return flash();
  pushUndo();
  put("lyr", s.a, get("lyr", s.a).replace(/-$/, "") + get("lyr", n));
  put("lyr", n, "");
  ed.typing = false;
  changed();
}

function clearSel() {
  const s = ed.sel;
  if (!s) return;
  pushUndo();
  for (let g = s.a; g <= s.b; g++) put(s.row, g, "");
  ed.typing = false;
  changed();
}

// ---------- takty a časti ----------
function toggleBreak() {
  const mi = mOf(ed.sel.a), m = ed.M[mi];
  if (mi === 0 || m.sec) return;
  pushUndo(); m.br = !m.br; changed();
}

function toggleSection() {
  const mi = mOf(ed.sel.a), m = ed.M[mi];
  if (mi === 0) return;
  if (m.sec) { pushUndo(); m.sec = null; changed(); return; }
  const name = prompt("Názov novej časti (napr. Sloha, Refrén, Medzihra):", "Refrén");
  if (name == null) return;
  pushUndo(); m.sec = { name: name.trim() || "Časť" }; m.br = true; changed();
}

function renameSection(mi) {
  let i = mi;
  while (i > 0 && !ed.M[i].sec) i--;
  const sec = ed.M[i].sec || (ed.M[i].sec = {});
  const name = prompt("Názov časti:", sec.name || "");
  if (name == null) return;
  pushUndo(); ed.M[i].sec = { ...sec, name: name.trim() }; changed();
}

function deleteMeasure() {
  const mi = mOf(ed.sel.a), m = ed.M[mi];
  if (ed.M.length < 2) return;
  pushUndo();
  const next = ed.M[mi + 1];
  if (next) {
    if (m.sec && !next.sec) next.sec = m.sec;
    if (m.br) next.br = true;
    if (!next.chord[0]) { // akord, ktorý v zmazanom takte znel, pokračuje ďalej
      const last = [...m.chord].reverse().find(Boolean);
      if (last) next.chord[0] = last;
    }
  }
  ed.M.splice(mi, 1);
  if (ed.timing) {
    const t = ed.timing;
    if (mi === ed.M.length) t.end = t.measureStarts[mi]; // zmazaný posledný takt
    t.measureStarts.splice(mi, 1);
    if (t.beats) t.beats.splice(mi * ed.bpmeas, ed.bpmeas);
  }
  ed.M[0].br = true; ed.M[0].sec = ed.M[0].sec || {};
  const g = Math.min(mi, ed.M.length - 1) * ed.spm;
  ed.sel = { row: ed.sel.row, a: g, b: g, anchor: g };
  changed();
}

function addMeasure() {
  if (ed.timing) return;
  const mi = mOf(ed.sel.a);
  pushUndo();
  ed.M.splice(mi + 1, 0, { chord: new Array(ed.spm).fill(""), lyr: new Array(ed.spm).fill(""), rest: {}, br: false, sec: null });
  changed();
}

function flash() {
  const t = $("selInfo");
  t.textContent = "Ďalej sa nedá – nie je voľné miesto.";
  setTimeout(tools, 1400);
}

// ---------- nahrávka ----------
function hasRec() { return !!(ed.song && ed.song.audio && ed.song.audio.full && ed.timing && ed.timing.beats); }
function beatT() { return [...ed.timing.beats, ed.timing.end]; }
function recBeat(t) {
  const B = beatT(), n = B.length - 1;
  if (t < B[0]) return (t - B[0]) / (B[1] - B[0]);
  if (t >= B[n]) return n + (t - B[n]) / (B[n] - B[n - 1]);
  let lo = 0, hi = n;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (B[m] <= t) lo = m; else hi = m; }
  return lo + (t - B[lo]) / (B[lo + 1] - B[lo]);
}

function play() {
  if (!hasRec()) return;
  if (ed.playing) return stopPlay();
  const url = ed.song.audio.full;
  if (!rec.src.endsWith(url)) rec.src = url;
  const mi = ed.sel ? mOf(ed.sel.a) : 0;
  const B = ed.timing.beats;
  rec.currentTime = Math.max(0, B[mi * ed.bpmeas] - (B[1] - B[0])); // doba predtým na nádych
  rec.playbackRate = +$("rate").value;
  rec.play().catch(() => {});
  ed.playing = true;
  $("playB").textContent = "❚❚";
  ed.raf = requestAnimationFrame(frame);
}

function stopPlay() {
  rec.pause();
  ed.playing = false;
  cancelAnimationFrame(ed.raf);
  ed.here.forEach((c) => c.classList.remove("here"));
  ed.here = [];
  $("playB").textContent = "▶";
}

function frame() {
  const g = Math.floor(recBeat(rec.currentTime) * ed.spb);
  if (g >= nSlots() || rec.ended) return stopPlay();
  const cells = g < 0 ? [] : [ed.cells.get("chd:" + g), ed.cells.get("lyr:" + g)].filter(Boolean);
  if (cells[0] !== ed.here[0]) {
    ed.here.forEach((c) => c.classList.remove("here"));
    cells.forEach((c) => c.classList.add("here"));
    ed.here = cells;
    const mEl = cells[0]?.parentElement;
    if (mEl && g % ed.spm === 0) mEl.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  ed.raf = requestAnimationFrame(frame);
}

// ---------- ukladanie do súboru ----------
const IDB = { db: null };
function idb() {
  return IDB.db || (IDB.db = new Promise((res, rej) => {
    const r = indexedDB.open("spevnik-editor", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("h");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function idbGet(k) {
  const db = await idb();
  return new Promise((res) => { const r = db.transaction("h").objectStore("h").get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
}
async function idbPut(k, v) {
  const db = await idb();
  return new Promise((res) => { const t = db.transaction("h", "readwrite"); t.objectStore("h").put(v, k); t.oncomplete = res; t.onerror = res; });
}

// Priečinok so súbormi piesní; pamätá sa zvlášť pre súkromné (s nahrávkou) a verejné piesne.
async function songDir(pick) {
  const key = ed.song.audio ? "dir-private" : "dir-public";
  let dir = pick ? null : await idbGet(key);
  if (dir && (await dir.queryPermission({ mode: "readwrite" })) !== "granted") {
    if ((await dir.requestPermission({ mode: "readwrite" })) !== "granted") dir = null;
  }
  if (!dir) {
    alert(`Vyber priečinok „${ed.song.audio ? "songs-private" : "songs"}“ v priečinku Spevník.`);
    dir = await window.showDirectoryPicker({ id: key, mode: "readwrite" });
    await idbPut(key, dir);
  }
  return dir;
}

async function exists(dir, name) {
  try { await dir.getFileHandle(name); return true; } catch { return false; }
}

async function writeFile(dir, name, text) {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(text);
  await w.close();
}

async function saveSong() {
  const song = toSong();
  const name = song.id + ".js", text = serialize(song);
  if (!window.showDirectoryPicker) { download(name, text); return done(); }
  try {
    let dir = await songDir(false);
    if (!(await exists(dir, name))) {
      if (!confirm(`V priečinku „${dir.name}“ nie je súbor ${name}. Vybrať iný priečinok?`)) {
        if (!confirm(`Vytvoriť nový súbor ${name} v „${dir.name}“?`)) return;
      } else dir = await songDir(true);
    }
    await writeFile(dir, name, text);
    if (await exists(dir, "vsetky.js")) { // zoznam súkromných piesní pre Spevník
      let all = "";
      for await (const [n, h] of dir.entries()) {
        if (h.kind === "file" && n.endsWith(".js") && n !== "vsetky.js") all += await (await h.getFile()).text();
      }
      await writeFile(dir, "vsetky.js", all);
    }
    done(`Uložené do ${dir.name}/${name}`);
  } catch (e) {
    if (e.name !== "AbortError") alert("Uloženie zlyhalo: " + e.message);
  }
}

function download(name, text) {
  const a = el("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function done(msg) {
  ed.dirty = false;
  save("draft:" + ed.song.id, undefined);
  // nové „pôvodné“ dáta – po prepnutí piesne sa neobnoví starý stav
  window.SONGS[ed.idx] = toSong();
  $("draftBar").hidden = true;
  tools();
  if (msg) { $("selInfo").textContent = msg; }
}

// ---------- správny text (zarovnanie k nahrávke v analyza/analyzuj.py) ----------
function openText() {
  $("textCmd").textContent = `.venv\\Scripts\\python analyzuj.py ${ed.song.id}`;
  $("textArea").value = load("text:" + ed.song.id, "");
  $("textDlg").showModal();
}

$("textDlg").addEventListener("close", async () => {
  if ($("textDlg").returnValue !== "save") return;
  const text = $("textArea").value.trim() + "\n";
  save("text:" + ed.song.id, text);
  if (!window.showDirectoryPicker) return download(ed.song.id + ".txt", text);
  try {
    const dir = await songDir(false);
    await writeFile(dir, ed.song.id + ".txt", text);
    $("selInfo").textContent = `Text uložený do ${dir.name}/${ed.song.id}.txt – spusti analýzu.`;
  } catch (e) {
    if (e.name !== "AbortError") alert("Uloženie zlyhalo: " + e.message);
  }
});

// ---------- výber piesne ----------
function open(idx) {
  stopPlay();
  const orig = window.SONGS[idx];
  ed.idx = idx;
  $("songSel").value = idx;
  ed.spb = orig.slotsPerBeat || 2;
  ed.bpmeas = orig.beatsPerMeasure || 4;
  ed.spm = ed.spb * ed.bpmeas;
  const draft = load("draft:" + orig.id, null);
  const song = draft || orig;
  ed.song = JSON.parse(JSON.stringify(song));
  delete ed.song.sections;
  ed.timing = song.timing ? JSON.parse(JSON.stringify(song.timing)) : null;
  delete ed.song.timing;
  ed.M = flatten(song);
  ed.sel = null; ed.undo = []; ed.redo = []; ed.dirty = !!draft;
  $("draftBar").hidden = !draft;
  $("textBtn").hidden = !ed.song.audio;
  $("meta").textContent = [`${ed.bpmeas}/4`, song.key && `tónina ${song.key}`, `${ed.M.length} taktov`,
    hasRec() ? "s nahrávkou" : "bez nahrávky"].filter(Boolean).join(" · ");
  save("edSong", orig.id);
  chordChips();
  render();
}

// ---------- ovládanie ----------
function init() {
  Chords.setH(load("opts", {}).useH ?? true); // rovnaké zobrazenie B/H ako v Spevníku
  const songs = window.SONGS || [];
  const sel = $("songSel");
  songs.forEach((s, i) => sel.append(new Option(s.title + (s.artist ? " – " + s.artist : ""), i)));
  sel.addEventListener("change", () => {
    if (ed.dirty && !confirm("Neuložené úpravy ostanú odložené v prehliadači. Prepnúť pieseň?")) {
      sel.value = ed.idx; return;
    }
    open(+sel.value);
  });

  const txt = $("txt");
  txt.addEventListener("input", () => setText(txt.value));
  txt.addEventListener("focus", () => { ed.typing = false; });
  txt.addEventListener("keyup", () => { ed.caret = txt.selectionStart; });
  txt.addEventListener("click", () => { ed.caret = txt.selectionStart; });
  txt.addEventListener("blur", () => { if (ed.sel && ed.sel.row === "chd") chordChips(); });
  txt.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      // ďalšia slabika s textom (pri akordoch ďalšia doba)
      const s = ed.sel, back = e.shiftKey;
      let g = s.a + (back ? -1 : 1);
      if (s.row === "lyr") while (g > 0 && g < nSlots() - 1 && !get("lyr", g)) g += back ? -1 : 1;
      else g = s.a + (back ? -ed.spb : ed.spb) - (s.a % ed.spb);
      select(s.row, g);
      txt.focus(); txt.select();
    } else if (e.key === "Escape") txt.blur();
    else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault(); move(e.key === "ArrowLeft" ? -1 : 1); txt.value = get(ed.sel.row, ed.sel.a);
    }
  });

  $("moveL").addEventListener("click", () => move(-1));
  $("moveR").addEventListener("click", () => move(1));
  $("splitB").addEventListener("click", split);
  $("joinB").addEventListener("click", join);
  $("clearB").addEventListener("click", clearSel);
  $("brB").addEventListener("click", toggleBreak);
  $("secB").addEventListener("click", toggleSection);
  $("delM").addEventListener("click", deleteMeasure);
  $("addM").addEventListener("click", addMeasure);
  $("undoB").addEventListener("click", undo);
  $("redoB").addEventListener("click", redo);
  $("playB").addEventListener("click", play);
  $("rate").addEventListener("change", () => { rec.playbackRate = +$("rate").value; });
  $("saveBtn").addEventListener("click", saveSong);
  $("textBtn").addEventListener("click", openText);
  $("helpBtn").addEventListener("click", () => $("helpDlg").showModal());
  $("draftDrop").addEventListener("click", () => {
    if (!confirm("Zahodiť neuložené úpravy a načítať pieseň zo súboru?")) return;
    save("draft:" + ed.song.id, undefined);
    open(ed.idx);
  });
  rec.addEventListener("ended", stopPlay);

  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea, select, dialog")) return;
    const k = e.key, s = ed.sel;
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "y") { e.preventDefault(); redo(); return; }
    if (k === " ") { e.preventDefault(); play(); return; }
    if (!s) return;
    if (k === "ArrowLeft" || k === "ArrowRight") {
      e.preventDefault();
      const d = k === "ArrowLeft" ? -1 : 1;
      if (e.altKey) move(d);
      else if (e.shiftKey) select(s.row, (s.anchor === s.a ? s.b : s.a) + d, true);
      else select(s.row, (d < 0 ? s.a : s.b) + d);
    } else if (k === "ArrowUp" || k === "ArrowDown") {
      e.preventDefault(); select(k === "ArrowUp" ? "chd" : "lyr", s.a);
    } else if (k === "Delete" || k === "Backspace") {
      e.preventDefault(); clearSel();
    } else if (k === "Enter") {
      e.preventDefault(); if (s.a === s.b) { $("txt").focus(); $("txt").select(); }
    }
  });

  if (!songs.length) return;
  const last = songs.findIndex((s) => s.id === load("edSong", ""));
  sel.value = last >= 0 ? last : 0;
  open(+sel.value);
}

init();
