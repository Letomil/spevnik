"use strict";
// Lekcia: kvintový kruh – ktoré tóny a akordy spolu dobre znejú.
// Vonkajší kruh = durové tóniny, vnútorný = ich paralelné molové. Susedia na kruhu sú si
// najbližší; zvýraznená výseč (tonika + sused vľavo a vpravo) je „rodina“ akordov tóniny.

(() => {
  const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
  const NAT = [0, 2, 4, 5, 7, 9, 11];
  const STEPS = { dur: [0, 2, 4, 5, 7, 9, 11], mol: [0, 2, 3, 5, 7, 8, 10] };
  const MAJ_ROOTS = ["C", "G", "D", "A", "E", "B", "F#", "Db", "Ab", "Eb", "Bb", "F"];
  const MIN_ROOTS = ["A", "E", "B", "F#", "C#", "G#", "D#", "Bb", "F", "C", "G", "D"];
  const RN = { dur: ["I", "ii", "iii", "IV", "V", "vi", "vii°"], mol: ["i", "ii°", "III", "iv", "v", "VI", "VII"] };
  const HINT = { 0: "domov", 3: "výlet", 4: "návrat" }; // I/i, IV/iv, V/v
  // Ktorý stupeň leží na kruhu: [kruh][posun voči tonike] → stupeň (0 = I)
  const FAMILY = {
    dur: { out: { "-1": 3, 0: 0, 1: 4 }, in: { "-1": 1, 0: 5, 1: 2 } },
    mol: { in: { "-1": 3, 0: 0, 1: 4 }, out: { "-1": 5, 0: 2, 1: 6 } },
  };
  const KEYS = 36; // tri oktávy od C3
  const mod = (a, n) => ((a % n) + n) % n;
  const pcOf = (name) => mod(NAT[LETTERS.indexOf(name[0])] + (name[1] === "#" ? 1 : name[1] === "b" ? -1 : 0), 12);
  const show = (name) => Chords.display(name);

  // Stupnica so správnym pravopisom: každé písmeno raz (F# dur má E#, nie F).
  function scale(rootName, mode) {
    const L0 = LETTERS.indexOf(rootName[0]), r = pcOf(rootName);
    return STEPS[mode].map((step, d) => {
      const letter = LETTERS[(L0 + d) % 7];
      const acc = mod(r + step - NAT[LETTERS.indexOf(letter)] + 6, 12) - 6;
      return { pc: mod(r + step, 12), off: step, name: letter + (acc > 0 ? "#".repeat(acc) : "b".repeat(-acc)) };
    });
  }

  // Trojzvuk na stupni d poskladaný z tónov stupnice (každý druhý tón).
  function triad(sc, d) {
    const notes = [0, 2, 4].map((j) => {
      const i = d + j;
      return { ...sc[i % 7], off: sc[i % 7].off + 12 * Math.floor(i / 7) };
    });
    const third = notes[1].off - notes[0].off, fifth = notes[2].off - notes[0].off;
    return { notes, q: third === 4 ? "" : fifth === 6 ? "dim" : "m" };
  }

  // ---------- geometria kruhu ----------
  const ang = (i) => -90 + i * 30;
  const polar = (r, deg) => {
    const a = (deg * Math.PI) / 180;
    return [(r * Math.cos(a)).toFixed(2), (r * Math.sin(a)).toFixed(2)];
  };
  function wedge(r1, r2, a0, a1) {
    const [x0, y0] = polar(r2, a0), [x1, y1] = polar(r2, a1), [x2, y2] = polar(r1, a1), [x3, y3] = polar(r1, a0);
    return `M${x0} ${y0}A${r2} ${r2} 0 0 1 ${x1} ${y1}L${x2} ${y2}A${r1} ${r1} 0 0 0 ${x3} ${y3}Z`;
  }

  function signature(i) {
    if (i === 0) return "bez predznamenaní";
    const [n, one, few, many] = i <= 6 ? [i, "krížik", "krížiky", "krížikov"] : [12 - i, "béčko", "béčka", "béčok"];
    return `${n} ${n === 1 ? one : n < 5 ? few : many}`;
  }

  function render(root) {
    let key = { i: 0, mode: "dur" }; // index na kruhu (C = 0, G = 1, …)
    let focus = 0; // vybraný stupeň (0 = tonika)

    root.innerHTML = `
      <div class="kruh">
        <div class="kruh-c">
          <div class="modes"><button data-m="dur">dur</button><button data-m="mol">mol</button></div>
          <div class="circle"></div>
          <p class="hint">Ťukni do zvýraznenej časti – zaznie akord. Ťukni inde – zmeníš tóninu.</p>
        </div>
        <div class="kruh-r">
          <h2 class="title"></h2>
          <div class="piano"></div>
          <div class="btns">
            <button class="b-chord">▶ Akord</button>
            <button class="b-scale sec">▶ Stupnica</button>
          </div>
          <h3>Akordy, ktoré spolu dobre znejú</h3>
          <div class="degs"></div>
          <h3>Ako to funguje</h3>
          <p>Zvýraznené klávesy patria do <b class="sc-name"></b>. Keď hráš len tieto tóny, všetko
            spolu ladí – môžeš ich miešať, ako chceš. Oranžovo orámovaný kláves je „domov“ (tonika).</p>
          <p>Na kruhu sú vedľa seba tóniny, ktoré sú si najbližšie. Zvýraznená výseč je rodina
            akordov tejto tóniny – idú dobre po sebe. Šípky ukazujú, kam hudbu ťahá:
            z <b>výletu</b> (IV) a z <b>návratu</b> (V) späť <b>domov</b> (I).</p>
          <p>Väčšina piesní si vystačí so štyrmi akordmi: I, IV, V a vi.
            Skús ich zahrať po sebe: I → V → vi → IV.</p>
          <div class="btns"><button class="b-pop sec">▶ I – V – vi – IV</button></div>
        </div>
      </div>`;
    const $ = (sel) => root.querySelector(sel);

    const tonicName = () => (key.mode === "dur" ? MAJ_ROOTS : MIN_ROOTS)[key.i];
    const keyLabel = () => (key.mode === "dur" ? `${show(tonicName())} dur` : `${show(tonicName()).toLowerCase()} mol`);
    const curScale = () => scale(tonicName(), key.mode);
    const base = () => pcOf(tonicName()); // tonika v prvej oktáve

    function degreeAt(ring, i) {
      const rel = mod(i - key.i + 6, 12) - 6;
      const d = FAMILY[key.mode][ring][rel];
      return d === undefined ? null : d;
    }

    function circleSvg() {
      const rn = RN[key.mode];
      let segs = "", labels = "", focusPath = "";
      for (const ring of ["out", "in"]) {
        const [r1, r2] = ring === "out" ? [118, 172] : [68, 118];
        for (let i = 0; i < 12; i++) {
          const d = degreeAt(ring, i), tonic = d === 0;
          const path = wedge(r1, r2, ang(i) - 15, ang(i) + 15);
          segs += `<path d="${path}" class="seg${d == null ? "" : tonic ? " ton" : " fam"}" data-ring="${ring}" data-i="${i}"/>`;
          if (d === focus) focusPath = `<path d="${path}" class="focus"/>`;
          const name = ring === "out" ? show(MAJ_ROOTS[i]) : show(MIN_ROOTS[i]) + "m";
          const [lx, ly] = polar(ring === "out" ? 150 : 97, ang(i));
          labels += `<text x="${lx}" y="${ly}" class="lbl ${ring}${d == null ? " far" : ""}${tonic ? " on-ton" : ""}">${name}</text>`;
          if (d != null) {
            const [rx, ry] = polar(ring === "out" ? 129 : 79, ang(i));
            labels += `<text x="${rx}" y="${ry}" class="rn${tonic ? " on-ton" : ""}">${rn[d]}</text>`;
          }
        }
      }
      // šípky: od suseda vpravo (V) a vľavo (IV) späť k tonike
      const R = 186, s = key.i;
      const arc = (from, sweep) => {
        const [x0, y0] = polar(R, ang(from) + (sweep ? 4 : -4)), [x1, y1] = polar(R, ang(s) + (sweep ? -8 : 8));
        return `<path d="M${x0} ${y0}A${R} ${R} 0 0 ${sweep} ${x1} ${y1}" class="arrow" marker-end="url(#ah)"/>`;
      };
      return `<svg viewBox="-200 -200 400 400" role="img" aria-label="Kvintový kruh, vybraná ${keyLabel()}">
        <defs><marker id="ah" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" class="ahd"/></marker></defs>
        ${segs}${focusPath}${labels}${arc(s + 1, 0)}${arc(s - 1, 1)}
        <circle r="64" class="mid"/>
        <text y="-9" class="mid-key">${keyLabel()}</text>
        <text y="16" class="mid-sig">${signature(key.i)}</text>
      </svg>`;
    }

    function chordKeys(d) {
      const b = base(), notes = triad(curScale(), d).notes.map((n) => b + n.off);
      return notes[0] >= 12 ? [notes[0] - 12, ...notes] : notes; // bas o oktávu nižšie, ak sa zmestí
    }

    function pianoSvg() {
      const sc = curScale(), b = base(), marks = new Map();
      const names = new Map(sc.map((n) => [n.pc, n.name]));
      for (let k = 0; k < KEYS; k++) {
        if (names.has(k % 12)) marks.set(k, { cls: "scale" + (k % 12 === b ? " tonic" : ""), label: show(names.get(k % 12)) });
      }
      triad(sc, focus).notes.forEach((n, j) => {
        marks.set(b + n.off, { cls: (j === 0 ? "root" : "on") + (mod(n.off, 12) === 0 ? " tonic" : ""), label: show(n.name) });
      });
      return Chords.keyboardSvg(marks, KEYS, `Stupnica ${keyLabel()} na klavíri`);
    }

    function update() {
      const sc = curScale(), rn = RN[key.mode];
      for (const b of root.querySelectorAll(".modes button")) b.classList.toggle("act", b.dataset.m === key.mode);
      $(".circle").innerHTML = circleSvg();
      $(".title").textContent = `${keyLabel()}: tóny, ktoré spolu znejú`;
      $(".sc-name").textContent = `stupnice ${keyLabel()}`;
      $(".piano").innerHTML = pianoSvg();
      $(".degs").innerHTML = sc.map((_, d) => {
        const t = triad(sc, d);
        return `<button class="deg${d === focus ? " sel" : ""}${d === 0 ? " ton" : ""}" data-d="${d}">
          <small>${rn[d]}</small><b>${show(t.notes[0].name)}${t.q}</b><i>${HINT[d] || ""}</i></button>`;
      }).join("");
      $(".b-chord").textContent = `▶ Akord ${show(triad(sc, focus).notes[0].name)}${triad(sc, focus).q}`;
      $(".b-pop").textContent = key.mode === "dur" ? "▶ I – V – vi – IV" : "▶ i – VII – VI – v";
    }

    function playChord(d = focus) {
      const keys = chordKeys(d);
      Learn.play(keys);
      Learn.flash($(".piano svg"), keys);
    }

    // ---------- ovládanie ----------
    $(".circle").addEventListener("click", (e) => {
      const p = e.target.closest("[data-ring]");
      if (!p) return;
      const ring = p.dataset.ring, i = +p.dataset.i, d = degreeAt(ring, i);
      if (d != null && d !== 0) focus = d;
      else { key = { i, mode: ring === "out" ? "dur" : "mol" }; focus = 0; }
      update();
      playChord();
    });
    root.querySelector(".modes").addEventListener("click", (e) => {
      const m = e.target.dataset.m;
      if (!m || m === key.mode) return;
      key = { i: key.i, mode: m };
      focus = 0;
      update();
      playChord();
    });
    $(".degs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-d]");
      if (!b) return;
      focus = +b.dataset.d;
      update();
      playChord();
    });
    $(".piano").addEventListener("click", (e) => {
      const k = e.target.dataset && e.target.dataset.k;
      if (k == null) return;
      Learn.play([+k]);
      Learn.flash($(".piano svg"), [+k]);
    });
    $(".b-chord").addEventListener("click", () => playChord());
    $(".b-scale").addEventListener("click", () => {
      const b = base(), keys = [...curScale().map((n) => b + n.off), b + 12];
      Learn.play(keys, { step: 0.3 });
      Learn.flash($(".piano svg"), keys, { step: 0.3 });
    });
    $(".b-pop").addEventListener("click", () => {
      const order = key.mode === "dur" ? [0, 4, 5, 3] : [0, 6, 5, 4]; // v mole: i – VII – VI – v
      order.forEach((d, n) => setTimeout(() => {
        focus = d;
        update();
        playChord(d);
      }, n * 900));
    });

    update();
  }

  Learn.add({ id: "kruh", title: "Čo spolu znie", render });
})();
