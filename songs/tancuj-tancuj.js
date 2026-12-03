// Pieseň v taktoch. Formát je popísaný v README.md.
// Ukážka – ľudová pieseň; akordy a rytmus sú orientačné, slúžia na odskúšanie zobrazenia.
window.SONGS = window.SONGS || [];
window.SONGS.push({
  id: "tancuj-tancuj",
  title: "Tancuj, tancuj",
  artist: "ľudová",
  key: "C",
  notation: "intl", // zápis akordov v zdroji: "intl" (B = h) alebo "sk" (B = b, H = h)
  bpm: 90,
  beatsPerMeasure: 4,
  slotsPerBeat: 2, // osminy: 1 + 2 + 3 + 4 +
  note: "Ukážka – akordy a rytmus sú orientačné.",
  patterns: {
    // jeden znak na slot: D = dole, U = hore, x = pridusený úder, . = nič
    zaklad: "D.DU.UDU",
    koniec: "D.......",
  },
  strum: "zaklad",
  sections: [
    {
      name: "Úvod",
      lines: [[{ chord: "C" }]],
    },
    {
      name: "1. časť",
      lines: [[
        { chord: "C", lyrics: ["Tan-", "cuj,", "tan-", "cuj,", "vy-", "krú-", "caj,", ""] },
        { chord: ["G7", "", "C", ""], lyrics: ["vy-", "krú-", "caj,", "", "len", "mi", "pie-", "cku"] },
        { chord: ["G7", "", "C", ""], lyrics: ["ne-", "zvá-", "ľaj,", "", "ne-", "zvá-", "ľaj.", ""] },
      ]],
    },
    {
      name: "2. časť",
      lines: [[
        { chord: "C", lyrics: ["Dob-", "rá", "pie-", "cka", "na", "zi-", "mu,", ""] },
        { chord: ["G7", "", "C", ""], lyrics: ["na", "zi-", "mu,", "", "ne-", "má", "kaž-", "dý"] },
        { chord: ["G7", "", "C", ""], lyrics: ["pe-", "ri-", "nu,", "", "pe-", "ri-", "nu.", ""] },
      ]],
    },
    {
      name: "Záver",
      lines: [[{ chord: "C", strum: "koniec" }]],
    },
  ],
});
