"use strict";
// Modul Učenie: register lekcií a spoločný zvuk klavíra.
// Nová lekcia = nový súbor v lessons/, ktorý zavolá Learn.add({ id, title, render(root) }).

window.Learn = (() => {
  const lessons = [];
  const planned = ["Rytmus a počítanie", "Intervaly", "Ako čítať akordy"]; // nápady na ďalšie lekcie
  let ac = null, master = null;

  // ---------- zvuk ----------
  // Kláves 0 = C3; jednoduchý syntetický „klavír“ (útok + doznievanie + tmavnúci filter).
  function audio() {
    if (!ac) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createDynamicsCompressor();
      master.connect(ac.destination);
    }
    if (ac.state === "suspended") ac.resume();
    return ac;
  }

  function tone(k, t, dur = 1.8) {
    const f = 130.81 * 2 ** (k / 12);
    const env = ac.createGain(), lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(Math.min(f * 8, 12000), t);
    lp.frequency.exponentialRampToValueAtTime(f * 1.5, t + dur);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.25, t + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    for (const [type, mult, vol] of [["triangle", 1, 1], ["sine", 2, 0.35], ["sine", 3, 0.12]]) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type;
      o.frequency.value = f * mult;
      g.gain.value = vol;
      o.connect(g).connect(lp);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
    lp.connect(env).connect(master);
  }

  // Zahrá klávesy naraz (s jemným rozložením), alebo po sebe pri step > 0.
  function play(keys, { step = 0, spread = 0.025 } = {}) {
    audio();
    const t0 = ac.currentTime + 0.03;
    keys.forEach((k, i) => tone(k, t0 + i * (step || spread), step ? 0.9 : 1.8));
    return (keys.length - 1) * (step || spread) + 0.03; // kedy zaznie posledný tón (s)
  }

  // Klávesy na klaviatúre: krátko zasvietia, keď znejú.
  function flash(svg, keys, { step = 0, spread = 0.025 } = {}) {
    keys.forEach((k, i) => {
      setTimeout(() => {
        const r = svg && svg.querySelector(`rect[data-k="${k}"]`);
        if (!r) return;
        r.classList.add("hit");
        setTimeout(() => r.classList.remove("hit"), step ? step * 900 : 600);
      }, i * (step || spread) * 1000);
    });
  }

  // ---------- lekcie ----------
  function add(lesson) { lessons.push(lesson); }

  function start() {
    // zobrazenie H/B podľa nastavenia v spevníku
    try { Chords.setH((JSON.parse(localStorage.getItem("opts")) || {}).useH ?? true); } catch { Chords.setH(true); }

    const tabs = document.getElementById("lessons"), root = document.getElementById("lesson");
    const open = (id) => {
      const l = lessons.find((x) => x.id === id) || lessons[0];
      for (const b of tabs.querySelectorAll("button[data-id]")) b.classList.toggle("act", b.dataset.id === l.id);
      root.textContent = "";
      l.render(root);
      if (location.hash !== "#" + l.id) history.replaceState(null, "", "#" + l.id);
    };
    for (const l of lessons) {
      const b = document.createElement("button");
      b.textContent = l.title;
      b.dataset.id = l.id;
      b.addEventListener("click", () => open(l.id));
      tabs.append(b);
    }
    for (const title of planned) {
      const b = document.createElement("button");
      b.textContent = title + " · čoskoro";
      b.disabled = true;
      tabs.append(b);
    }
    open(location.hash.slice(1));
  }

  return { add, start, play, flash };
})();
