"use strict";
// Akordy: rozbor názvu, tóny, prstoklad na gitaru a kreslenie diagramov (SVG).
// Gitara: najprv tabuľka bežných otvorených akordov, inak posuvný barré tvar (E alebo A).

window.Chords = (() => {
  const SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
  const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11, H: 11 }; // H = slovenské B
  const TUNING = [4, 9, 2, 7, 11, 4]; // E A D G B e (od hrubej struny)
  const mod = (a, n) => ((a % n) + n) % n;

  // intervaly v poltónoch od základného tónu
  const QUAL = {
    "": [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11],
    6: [0, 4, 7, 9], m6: [0, 3, 7, 9], sus2: [0, 2, 7], sus4: [0, 5, 7], "7sus4": [0, 5, 7, 10],
    dim: [0, 3, 6], dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10], aug: [0, 4, 8],
    9: [0, 4, 7, 10, 14], add9: [0, 4, 7, 14], m9: [0, 3, 7, 10, 14],
  };
  const ALIAS = {
    maj: "", M: "", M7: "maj7", "Δ": "maj7", "Δ7": "maj7", "7maj": "maj7",
    sus: "sus4", 2: "sus2", 4: "sus4", "7sus": "7sus4",
    "°": "dim", o: "dim", "°7": "dim7", o7: "dim7", "ø": "m7b5", "ø7": "m7b5", "m7/5-": "m7b5", "m75-": "m7b5",
    "+": "aug", "5+": "aug",
  };

  // Zápis zdroja (notation): "intl" = B je h (H prijímame tiež), "sk" = B je b, H je h
  // (rovnako píšu aj Česi a Nemci).
  function readNote(letter, acc, notation) {
    const skB = notation === "sk" && letter === "B";
    const pc = mod((skB ? 10 : LETTER[letter]) + (acc === "#" ? 1 : acc === "b" ? -1 : 0), 12);
    return { pc, flat: acc === "b" || skB };
  }

  function parse(name, notation = "intl") {
    const m = /^([A-H])([#b]?)([^/]*)(?:\/([A-H])([#b]?))?$/.exec(String(name).trim());
    if (!m) return null;
    let q = m[3].replace(/^(min|mi|-)/, "m"); // Ami, Amin, A- → Am
    if (q in ALIAS) q = ALIAS[q];
    if (!(q in QUAL)) return null;
    const r = readNote(m[1], m[2], notation);
    const root = r.pc;
    const flat = r.flat || root === 0 || root === 5 || ((root === 2 || root === 7) && /^(m|dim)/.test(q));
    const bass = m[4] ? readNote(m[4], m[5], notation) : null;
    return { name, root, rootFlat: r.flat, suffix: m[3], q, iv: QUAL[q], flat: flat && q !== "aug", bass };
  }

  // Zobrazovanie: medzinárodne (B, Bb), alebo po slovensky (H, B).
  let useH = false;
  const setH = (on) => { useH = !!on; };
  const skName = (n) => (!useH ? n : n === "B" ? "H" : n === "Bb" ? "B" : n);
  const noteName = (pc, flat) => skName((flat ? FLAT : SHARP)[mod(pc, 12)]);
  const noteNames = (ch) => ch.iv.map((iv) => noteName(ch.root + iv, ch.flat));
  const label = (ch) => noteName(ch.root, ch.rootFlat) + ch.suffix + (ch.bass ? "/" + noteName(ch.bass.pc, ch.bass.flat) : "");

  // ---------- gitara ----------
  // pražce od 6. struny (x = nehrá) a prsty (0 = voľná / nehrá)
  const OPEN = {
    C: ["x32010", "032010"], C7: ["x32310", "032410"], Cmaj7: ["x32000", "032000"], Cadd9: ["x32030", "021030"],
    D: ["xx0232", "000132"], Dm: ["xx0231", "000231"], D7: ["xx0212", "000213"], Dm7: ["xx0211", "000211"],
    Dmaj7: ["xx0222", "000123"], Dsus2: ["xx0230", "000130"], Dsus4: ["xx0233", "000134"],
    E: ["022100", "023100"], Em: ["022000", "023000"], E7: ["020100", "020100"], Em7: ["020000", "020000"],
    Esus4: ["022200", "023400"], Fmaj7: ["xx3210", "003210"],
    G: ["320003", "210003"], G7: ["320001", "320001"], Gmaj7: ["320002", "320001"],
    A: ["x02220", "001230"], Am: ["x02210", "002310"], A7: ["x02020", "002030"], Am7: ["x02010", "002010"],
    Amaj7: ["x02120", "002130"], Asus2: ["x02200", "001200"], Asus4: ["x02230", "001230"],
    B7: ["x21202", "021304"],
  };
  // posuvné tvary: posun voči pražcu základného tónu na 6. (E) alebo 5. (A) strune
  const N = null;
  const E_SHAPE = {
    "": [0, 2, 2, 1, 0, 0], m: [0, 2, 2, 0, 0, 0], 7: [0, 2, 0, 1, 0, 0], m7: [0, 2, 0, 0, 0, 0],
    maj7: [0, 2, 1, 1, 0, 0], 6: [0, 2, 2, 1, 2, 0], m6: [0, 2, 2, 0, 2, 0], sus4: [0, 2, 2, 2, 0, 0],
    "7sus4": [0, 2, 0, 2, 0, 0], 9: [0, 2, 0, 1, 0, 2],
  };
  const A_SHAPE = {
    "": [N, 0, 2, 2, 2, 0], m: [N, 0, 2, 2, 1, 0], 7: [N, 0, 2, 0, 2, 0], m7: [N, 0, 2, 0, 1, 0],
    maj7: [N, 0, 2, 1, 2, 0], 6: [N, 0, 2, 2, 2, 2], m6: [N, 0, 2, 2, 1, 2], sus2: [N, 0, 2, 2, 0, 0],
    sus4: [N, 0, 2, 2, 3, 0], "7sus4": [N, 0, 2, 0, 3, 0], dim: [N, 0, 1, 2, 1, N], dim7: [N, 0, 1, 2, 1, 2],
    m7b5: [N, 0, 1, 0, 1, N], aug: [N, 0, 3, 2, 2, 1], 9: [N, 0, -1, 0, 0, 0],
  };

  function guitar(ch) {
    for (const key of [SHARP[ch.root] + ch.q, FLAT[ch.root] + ch.q]) {
      const o = OPEN[key];
      if (o) return { frets: [...o[0]].map((c) => (c === "x" ? null : +c)), fingers: [...o[1]].map(Number), barre: null };
    }
    let best = null;
    for (const [shape, rootPc] of [[E_SHAPE, 4], [A_SHAPE, 9]]) {
      const offs = shape[ch.q];
      if (!offs) continue;
      let f = mod(ch.root - rootPc, 12);
      if (f + Math.min(...offs.filter((o) => o != null)) < 0) f += 12;
      if (!best || f < best.f) best = { f, offs };
    }
    if (!best) return null;

    const frets = best.offs.map((o) => (o == null ? null : best.f + o));
    let barre = null;
    if (best.f > 0) {
      const from = frets.indexOf(best.f), to = frets.lastIndexOf(best.f);
      if (to > from && frets.slice(from, to + 1).every((x) => x != null && x >= best.f)) barre = { fret: best.f, from, to };
    }
    // prsty: barré = 1, ostatné podľa pražca a struny
    const fingers = frets.map(() => 0);
    let next = 1;
    if (barre) { for (let i = barre.from; i <= barre.to; i++) if (frets[i] === barre.fret) fingers[i] = 1; next = 2; }
    const rest = frets.map((f, i) => ({ f, i }))
      .filter(({ f, i }) => f > 0 && !fingers[i])
      .sort((a, b) => a.f - b.f || a.i - b.i);
    // pri barré, keď je najbližší prst až o 2 pražce ďalej, hrajú prsteník a malíček (napr. Gm)
    if (barre && rest.length && rest.length <= 2 && rest[0].f >= barre.fret + 2) next = 3;
    rest.forEach(({ i }) => { fingers[i] = next <= 4 ? next++ : 0; });
    return { frets, fingers, barre };
  }

  function guitarSvg(ch) {
    const g = guitar(ch);
    if (!g) return '<p class="nofit">Prstoklad pre tento akord zatiaľ nepoznám.</p>';
    const X0 = 32, DX = 22, Y0 = 40, DY = 30, ROWS = 5;
    const played = g.frets.filter((f) => f > 0);
    const base = Math.max(0, ...played) <= 4 ? 1 : Math.min(...played);
    const sx = (i) => X0 + i * DX, fy = (f) => Y0 + (f - base + 0.5) * DY;
    const isRoot = (i, f) => mod(TUNING[i] + f, 12) === ch.root;
    const bottom = Y0 + ROWS * DY;

    let s = `<svg class="gtr" viewBox="0 0 170 ${bottom + 22}" role="img" aria-label="Gitarový prstoklad ${ch.name}">`;
    for (let r = 0; r <= ROWS; r++) {
      const y = Y0 + r * DY;
      s += `<line x1="${sx(0)}" x2="${sx(5)}" y1="${y}" y2="${y}" class="${r === 0 && base === 1 ? "nut" : "fret"}"/>`;
    }
    for (let i = 0; i < 6; i++) s += `<line x1="${sx(i)}" x2="${sx(i)}" y1="${Y0}" y2="${bottom}" class="string"/>`;
    if (base > 1) s += `<text x="${X0 - 12}" y="${fy(base) + 5}" class="fr" text-anchor="end">${base}</text>`;
    if (g.barre) {
      const { fret, from, to } = g.barre;
      s += `<rect x="${sx(from) - 10}" y="${fy(fret) - 10}" width="${sx(to) - sx(from) + 20}" height="20" rx="10" class="barre"/>`;
      s += `<text x="${sx(from)}" y="${fy(fret) + 5}" class="fing" text-anchor="middle">1</text>`;
    }
    g.frets.forEach((f, i) => {
      if (f == null) s += `<text x="${sx(i)}" y="${Y0 - 9}" class="mark" text-anchor="middle">×</text>`;
      else if (f === 0) s += `<circle cx="${sx(i)}" cy="${Y0 - 15}" r="6" class="open${isRoot(i, 0) ? " root" : ""}"/>`;
      else if (!(g.barre && f === g.barre.fret && i >= g.barre.from && i <= g.barre.to)) {
        s += `<circle cx="${sx(i)}" cy="${fy(f)}" r="10" class="dot${isRoot(i, f) ? " root" : ""}"/>`;
        if (g.fingers[i]) s += `<text x="${sx(i)}" y="${fy(f) + 5}" class="fing" text-anchor="middle">${g.fingers[i]}</text>`;
      }
    });
    [...(useH ? "EADGHE" : "EADGBE")].forEach((n, i) => { s += `<text x="${sx(i)}" y="${bottom + 17}" class="sname" text-anchor="middle">${n}</text>`; });
    return s + "</svg>";
  }

  // ---------- klavír ----------
  const WHITE = [0, 2, 4, 5, 7, 9, 11];

  // Klaviatúra od tónu C; marks: Map(kláves → { cls: "root" | "on" | "scale …", label }).
  function keyboardSvg(marks, keys = 29, aria = "Klaviatúra") {
    const W = 22, H = 100, BW = 14, BH = 60;
    const x = [];
    let wi = 0;
    for (let k = 0; k < keys; k++) {
      if (WHITE.includes(k % 12)) x[k] = wi++ * W;
      else x[k] = wi * W - BW / 2;
    }
    let whites = "", blacks = "";
    for (let k = 0; k < keys; k++) {
      const white = WHITE.includes(k % 12), m = marks.get(k);
      const w = white ? W : BW, h = white ? H : BH;
      let key = `<rect data-k="${k}" x="${x[k] + 0.5}" y="0.5" width="${w}" height="${h}" rx="3" class="${white ? "kw" : "kb"}${m ? " " + m.cls : ""}"/>`;
      if (m && m.label) key += `<text x="${x[k] + w / 2 + 0.5}" y="${h - 8}" class="kl" text-anchor="middle">${m.label}</text>`;
      if (white) whites += key; else blacks += key;
    }
    return `<svg class="pno" viewBox="0 0 ${wi * W + 1} ${H + 1}" role="img" aria-label="${aria}">${whites}${blacks}</svg>`;
  }

  function pianoSvg(ch) {
    const marks = new Map(ch.iv.map((iv) => [ch.root + iv, { cls: iv === 0 ? "root" : "on", label: noteName(ch.root + iv, ch.flat) }]));
    return keyboardSvg(marks, 29, `Akord ${ch.name} na klavíri`);
  }

  return { parse, label, noteName, display: skName, noteNames, setH, guitar, guitarSvg, pianoSvg, keyboardSvg };
})();
