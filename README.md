# Spevník v taktoch

Spevník pre ľudí, ktorí (zatiaľ) neudržia rytmus. Každý takt je samostatný rámček
s rovnakou mriežkou dôb, takže je presne vidieť:

- **kde takt začína a končí** (hrubá čiara),
- **počítanie** `1 + 2 + 3 + 4 +` nad každým taktom,
- **kedy sa mení akord** (zvýraznený akord presne na dobe, kde sa mení),
- **kam brnknúť** – šípky ↓ ↑ na každej osmine,
- **ktorú slabiku spievať** na ktorej dobe.

Pri prehrávaní ide po mriežke žltý kurzor, spodný panel ukazuje aktuálny akord,
nasledujúci akord („ďalší G7 o 2 doby“) a svietiace doby taktu. Metronóm, odpočet
jedného taktu, nastaviteľné tempo, ťuknutím na takt sa dá skočiť na ľubovoľné miesto.

Ťuknutím na akord (v takte alebo v spodnom paneli) sa ukáže **prstoklad na gitaru**
(prsty, barré, voľné/nehrané struny, základný tón oranžovo) a **akord na klavíri**.
Bežné akordy majú otvorený prstoklad, ostatné sa dopočítajú ako barré. Prijíma aj
zápisy ako `Ami`, `Hmi7`, `F#m`. Prepínač **Slovenské H** mení len zobrazenie
(H namiesto B, B namiesto Bb); ako sa akordy v piesni *čítajú*, určuje pole `notation`.

## Moduly

| Stránka | Súbory | Stav |
|---|---|---|
| **Spevník** – prehrávanie piesne v taktoch | `index.html`, `app.js`, `songs/` | funguje |
| **Učenie** – lekcie, pridávajú sa postupne | `ucenie.html`, `learn.js`, `lessons/*.js` | 1 lekcia |
| **Tvorba** – editor piesne (text, posuny, akordy, takty, časti) | `tvorba.html`, `editor.js` | funguje na PC (Chrome/Edge) |
| **Ladička** – gitara, ukulele, basa, chromatická | `ladicka.html`, `tuner.js` | funguje |

Ladička: detekcia výšky tónu algoritmom YIN (presnosť pod 1 cent), ladenia v poli `TUNINGS`
v `tuner.js` (nové ladenie = jeden riadok). Ťuknutie na kolík zahrá tón struny a zamkne ju.
Test bez mikrofónu: `ladicka.html?test=110` (frekvencia v Hz).
Mikrofón funguje len cez `https` alebo `localhost` – na telefóne cez IP adresu PC nie.

Editor (**Tvorba**): ťuknutie vyberie slabiku/akord, Shift+ťuknutie úsek. Prepisovanie v políčku dole,
◀ ▶ (Alt+šípky) posun o osminu – susedia sa odsunú po najbližšie voľné miesto, aj cez takty.
Rozdeliť/Spojiť slabiky, nový riadok, nová časť, zmazanie taktu, späť/znova, prehratie nahrávky
od vybraného taktu (aj spomalene). Rozpracované úpravy sa držia v prehliadači; **Uložiť** zapíše
`<id>.js` (a `vsetky.js`) priamo do priečinka – prvýkrát sa vyberie `songs-private` (súkromné) alebo `songs`.
Pri piesňach z analýzy je tlačidlo **Vložiť správny text**: text sa uloží do `songs-private/<id>.txt`
a `analyza/analyzuj.py <id>` ho zarovná k nahrávke namiesto prepisu (ručné úpravy sa tým prepíšu,
predošlá verzia ostane ako `<id>.js.bak`).

Spoločné: `chords.js` (akordy, prstoklady, klaviatúra), `style.css`.

**Nová lekcia** = nový súbor v `lessons/`, ktorý zavolá
`Learn.add({ id, title, render(root) })`, a riadok `<script>` v `ucenie.html`.
K dispozícii je `Learn.play(klávesy)` (zvuk klavíra, kláves 0 = C3), `Learn.flash(svg, klávesy)`
a `Chords.keyboardSvg(značky)`.

Lekcia **Čo spolu znie**: kvintový kruh (dur vonku, mol vnútri). Vybraná tónina a jej susedia
tvoria „rodinu“ akordov (I, IV, V, ii, iii, vi), šípky ukazujú ťah V → I a IV → I.
Klaviatúra ukazuje tóny stupnice, vybraný akord a dá sa na nej hrať.

## Kde appka beží

**https://letomil.github.io/spevnik/** (GitHub Pages z vetvy `main`, repozitár
`Letomil/spevnik`, verejný). V Chrome na telefóne: menu ⋮ → *Pridať na plochu* –
otvorí sa ako samostatná appka, funguje aj bez signálu.

Aktualizácia = `git push` do `main`; GitHub stránku zostaví do minúty. Pri novom súbore
ho doplň do zoznamu `FILES` v `sw.js` a zvýš číslo v `CACHE`, aby fungoval aj offline.

Piesne s autorsky chránenými textami **nepatria do verejného repozitára**.

## Spustenie prototypu

Otvoriť `index.html` v prehliadači (stačí dvojklik, netreba server).
Na Android telefóne: skopírovať priečinok do telefónu alebo ho servírovať
z PC (`npx serve .`) a otvoriť v Chrome.

## Formát piesne

Pieseň je jeden súbor v `songs/`. Štruktúra: **sekcie → riadky → takty**.
Každý takt má `beatsPerMeasure × slotsPerBeat` slotov (pri 4/4 v osminách = 8).

```js
{
  id: "tancuj-tancuj",
  title: "Tancuj, tancuj",
  notation: "intl",        // zápis akordov v zdroji: "intl" (B = h) | "sk" (B = b, H = h)
  bpm: 90,
  beatsPerMeasure: 4,      // 4/4
  slotsPerBeat: 2,         // osminy
  patterns: { zaklad: "D.DU.UDU" },  // D dole, U hore, x pridusiť, . nič
  strum: "zaklad",         // predvolený rytmus (dá sa prepísať v sekcii aj v takte)
  sections: [
    { name: "1. časť", lines: [[
      { chord: "C",               lyrics: ["Tan-","cuj,","tan-","cuj,","vy-","krú-","caj,",""] },
      { chord: ["G7","","C",""],  lyrics: [ ... 8 slabík/prázdnych ... ] }
    ]]}
  ]
}
```

- `chord`: reťazec = akord na celý takt; pole so 4 prvkami = akord na každú dobu
  (`""` = drží predchádzajúci); pole s 8 prvkami = akord na každú osminu (synkopy).
- `lyrics`: jedna položka na slot; prázdny reťazec = nespieva sa.
- `strum`: názov vzoru z `patterns` alebo priamo reťazec, napr. `"D......."`.
- `notation`: ako sú akordy zapísané v zdroji. `"intl"` (anglické weby, Ultimate Guitar):
  `B` = h, `Bb` = b. `"sk"` (slovenské/české/nemecké spevníky, napr. supermusic.sk):
  `H` = h, `B` = b. Pri `"intl"` sa `H` tiež prečíta ako h. **Pole treba vyplniť podľa
  zdroja, inak sa akord `B` prečíta zle (h verzus b).**

- `audio` (nepovinné): `{ full: "cesta.m4a", karaoke: "cesta-sprievod.m4a" }` – nahrávka a sprievod
  bez spevu. Spolu s `timing` (`beats` = čas každej doby v nahrávke, `measureStarts`, `end`)
  umožní prehrávať pieseň s nahrávkou: kurzor ide podľa nahrávky, tempo ju spomalí bez zmeny
  výšky tónu (50–150 %). Vyrába ich `analyza/analyzuj.py`; súbory sú len v `songs-private/`.

Formát je zámerne jednoduchý a explicitný – má ho vedieť vyrobiť aj agent, aj človek ručne.

## Spracovanie: v aplikácii, alebo vopred?

| Úloha | Kde | Prečo |
|---|---|---|
| Text, akordy, rytmus brnkania, rozdelenie do taktov | **vopred** (agent / PC) | treba vyhľadávanie na webe a jazykový model |
| Tempo, začiatky taktov, melódia spevu z nahrávky | **vopred** (PC/server) | ťažké modely: oddelenie hlasu (Demucs), melódia (basic-pitch), tempo a doby (madmom / beat tracking), akordy (Chordino) |
| Metronóm, kurzor, zobrazenie | **v aplikácii** | hotové v prototype |
| Mikrofón: či brnkám načas (detekcia úderov) | **v aplikácii** | jednoduchý, beží v reálnom čase aj na slabšom mobile |
| Mikrofón: výška spevu vs. melódia (karaoke čiara) | **v aplikácii** | detekcia výšky tónu (YIN) je lacná, porovnáva sa s vopred pripravenou melódiou |
| Mikrofón: rozpoznanie akordu z gitary | v aplikácii (neskôr) | chroma analýza, stredne náročné |

Teda: **ťažká analýza pôvodnej nahrávky vopred, spätná väzba na moje hranie v telefóne.**

## Plán

1. ✅ Prototyp zobrazenia v taktoch + metronóm (tento priečinok).
2. Mikrofón: detekcia úderov → ukázať, či brnkám skôr/neskôr ako šípka.
3. Viac piesní, editor/import (napr. z formátu ChordPro + doplnenie taktov).
4. Agent: názov piesne → text + akordy + tempo + rozdelenie do taktov → súbor v `songs/`.
   Pri sťahovaní akordov musí určiť a zapísať `notation` (B = h, alebo B = b).
   Zo zdroja to vyplýva (slovenský/český web → `"sk"`, anglický → `"intl"`) a dá sa to
   overiť: ak sa v piesni vyskytuje `H`, je to `"sk"`; akord `B` v tónine F, d mol
   alebo pri `Eb`/`Gm` ukazuje na b. Pri nejasnosti sa opýtať.
5. Melódia spevu (MIDI z nahrávky) → karaoke čiara + porovnanie s mikrofónom.
6. Zabalenie do Android aplikácie (PWA alebo Capacitor; natívne Kotlin len ak bude
   problém s oneskorením zvuku).

Poznámka: texty piesní sú chránené autorským právom – pre súkromné použitie OK,
pri zdieľaní aplikácie s inými treba riešiť licenciu (alebo nech si piesne každý pripraví sám).
