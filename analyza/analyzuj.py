"""Analýza piesne z nahrávky → súbor piesne v taktoch pre Spevník.

Použitie (z priečinka analyza, s prostredím .venv):
    python analyzuj.py <id> --url "https://www.youtube.com/watch?v=..." --nazov "Názov" --interpret "Kto"
    python analyzuj.py <id> --audio "C:/cesta/piesen.mp3" --nazov "Názov"

Kroky (medzivýsledky v data/<id>/, pri opakovanom behu sa nepočítajú znova; --znova <krok> vynúti):
    zvuk     – stiahnutie / prevod na WAV 44,1 kHz
    stopy    – oddelenie spevu od sprievodu (Demucs)
    doby     – doby a začiatky taktov (beat_this)
    slova    – text a čas každého slova a písmena (WhisperX); ak existuje ../songs-private/<id>.txt
               (správny text vložený v editore), zarovná sa k nahrávke ten namiesto prepisu
    akordy   – akordy zo sprievodu (chroma + skrytý Markovov model, po dobách)
    piesen   – poskladanie do mriežky taktov → ../songs-private/<id>.js
               + nahrávka a sprievod bez spevu (.m4a) na prehrávanie v Spevníku

Výsledok obsahuje text piesne – patrí len do súkromného priečinka songs-private/ (mimo git).
Program nikdy nevypisuje text piesne na obrazovku, len štatistiky.
"""

import argparse
import difflib
import json
import re
import os
import shutil
import subprocess
import sys
import unicodedata
from pathlib import Path

import numpy as np
import soundfile as sf

sys.stdout.reconfigure(encoding="utf-8")  # konzola Windows (cp1252) nevie diakritiku a šípky
ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
OUT_DIR = ROOT.parent / "songs-private"
STEPS = ["zvuk", "stopy", "doby", "slova", "akordy", "piesen"]


# ---------------------------------------------------------------- pomocné
def find_ffmpeg():
    """ffmpeg z PATH alebo z balíčka winget; pridá ho do PATH (WhisperX ho volá priamo)."""
    exe = shutil.which("ffmpeg")
    if not exe:
        base = Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "WinGet" / "Packages"
        hits = sorted(base.glob("Gyan.FFmpeg*/**/bin/ffmpeg.exe"))
        if not hits:
            sys.exit("Nenašiel som ffmpeg.")
        exe = str(hits[0])
        os.environ["PATH"] = str(Path(exe).parent) + os.pathsep + os.environ["PATH"]
    return exe


def device():
    import torch
    return "cuda" if torch.cuda.is_available() else "cpu"


def free_gpu():
    import gc
    import torch
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def save_json(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def say(msg):
    print(msg, flush=True)


# ---------------------------------------------------------------- 1. zvuk
def step_zvuk(d, args):
    ffmpeg = find_ffmpeg()
    src = args.audio
    if args.url:
        say("  sťahujem zvuk…")
        tmpl = str(d / "stiahnute.%(ext)s")
        cmd = [sys.executable, "-m", "yt_dlp", "-f", "bestaudio/best", "--no-playlist",
               "--js-runtimes", "node", "--ffmpeg-location", str(Path(ffmpeg).parent),
               "-o", tmpl, args.url]
        subprocess.run(cmd, check=True)
        src = next(p for p in d.glob("stiahnute.*"))
    if not src:
        sys.exit("Zadaj --url alebo --audio.")
    subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-i", str(src), "-ac", "2", "-ar", "44100",
                    str(d / "piesen.wav")], check=True)
    info = sf.info(str(d / "piesen.wav"))
    say(f"  dĺžka {info.duration:.0f} s")


# ---------------------------------------------------------------- 2. stopy
def step_stopy(d, args):
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    dev = device()
    model = get_model("htdemucs").to(dev).eval()
    wav, sr = sf.read(str(d / "piesen.wav"), dtype="float32", always_2d=True)
    wav = torch.from_numpy(wav.T.copy())
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    with torch.no_grad():
        src = apply_model(model, ((wav - mean) / std)[None].to(dev), device=dev,
                          split=True, overlap=0.25, progress=False)[0]
    src = (src * std + mean).cpu()
    vocals = src[model.sources.index("vocals")]
    accomp = src.sum(0) - vocals
    sf.write(str(d / "spev.wav"), vocals.numpy().T, sr)
    sf.write(str(d / "sprievod.wav"), accomp.numpy().T, sr)
    del model, src
    free_gpu()
    say(f"  spev a sprievod oddelené ({dev})")


# ---------------------------------------------------------------- 3. doby
def step_doby(d, args):
    from beat_this.inference import Audio2Beats

    sig, sr = sf.read(str(d / "piesen.wav"), dtype="float32", always_2d=True)
    a2b = Audio2Beats(checkpoint_path="final0", device=device(), dbn=False)
    beats, downbeats = a2b(sig.mean(1), sr)
    save_json(d / "doby.json", {"beats": [float(b) for b in beats], "downbeats": [float(b) for b in downbeats]})
    del a2b
    free_gpu()
    ibi = np.median(np.diff(beats))
    say(f"  {len(beats)} dôb, {len(downbeats)} taktov, tempo ≈ {60 / ibi:.0f} BPM")


# ---------------------------------------------------------------- 4. slová
def _norm(w):
    w = unicodedata.normalize("NFC", w.lower())
    return re.sub(r"[^\w]", "", w)


def text_segments(text, segments, dur):
    """Riadky vloženého textu → segmenty s približným časom podľa prepisu (pre whisperx.align).

    Slová textu sa spárujú so slovami prepisu (difflib); zhodné aj nahradené (zle počuté) slová
    preberú čas z prepisu, riadok dostane čas od prvého po posledné spárované slovo.
    Riadky bez spárovaného slova dostanú čas medzi susedmi.
    """
    lines = []
    for raw in text.splitlines():
        line = re.sub(r"^\s*(R(ef)?\.?\s*\d*\s*:|\d+\.\s+|\[[^\]]*\])\s*", "", raw).strip()  # „Ref:“, „1.“, [Sloha]
        if line:
            lines.append(line)
    uw = [(li, w) for li, l in enumerate(lines) for w in l.split() if _norm(w)]
    tw = [w for s in segments for w in s.get("words", []) if w.get("start") is not None and _norm(w.get("word", ""))]
    a, b = [_norm(w) for _, w in uw], [_norm(w["word"]) for w in tw]
    times = [None] * len(uw)
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    same = 0
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op == "equal":
            same += i2 - i1
            for k in range(i2 - i1):
                times[i1 + k] = (tw[j1 + k]["start"], tw[j1 + k]["end"])
        elif op == "replace":  # zle počuté slová – rozdeliť čas úseku rovnomerne
            t0, t1 = tw[j1]["start"], tw[j2 - 1]["end"]
            n = i2 - i1
            for k in range(n):
                times[i1 + k] = (t0 + (t1 - t0) * k / n, t0 + (t1 - t0) * (k + 1) / n)
    # kúsky = časti riadku; riadok sa delí pri pauze > GAP s, aby okno zarovnania bolo tesné
    GAP = 2.5
    chunks = []  # {line, words:[…], s, e}
    for li in range(len(lines)):
        cur = None
        for (wl, w), t in zip(uw, times):
            if wl != li:
                continue
            if cur is None or (t and cur["e"] is not None and t[0] - cur["e"] > GAP):
                cur = {"line": li, "words": [], "s": None, "e": None}
                chunks.append(cur)
            cur["words"].append(w)
            if t:
                cur["s"] = t[0] if cur["s"] is None else min(cur["s"], t[0])
                cur["e"] = t[1] if cur["e"] is None else max(cur["e"], t[1])
    missing = 0
    for ci, c in enumerate(chunks):  # bez času – medzi susedov
        if c["s"] is None:
            missing += 1
            prev = next((chunks[k]["e"] for k in range(ci - 1, -1, -1) if chunks[k]["e"] is not None), 0.0)
            nxt = next((chunks[k]["s"] for k in range(ci + 1, len(chunks)) if chunks[k]["s"] is not None), dur)
            c["s"], c["e"] = prev, max(prev + 0.5, nxt)
    segs = [{"text": " ".join(c["words"]), "start": max(0.0, c["s"] - 0.4), "end": min(dur, c["e"] + 0.4)}
            for c in chunks]
    line_of = [c["line"] for c in chunks]
    stats = {"riadkov": len(lines), "slov": len(uw), "zhoda_%": round(100 * same / max(1, len(uw))),
             "bez_casu": missing}
    return segs, line_of, stats


def step_slova(d, args):
    import torch  # noqa: F401 – načíta knižnice CUDA skôr ako WhisperX
    import whisperx

    find_ffmpeg()
    dev = device()
    audio = whisperx.load_audio(str(d / "spev.wav"))
    cache = d / "prepis.json"  # surový prepis so zarovnaním slov (obsahuje text – nikdy nevypisovať)
    if cache.exists() and "slova" not in args.znova:
        aligned = load_json(cache)
    else:
        try:
            model = whisperx.load_model(args.whisper, dev, compute_type="float16" if dev == "cuda" else "int8",
                                        language=args.jazyk)
            result = model.transcribe(audio, batch_size=4, language=args.jazyk)
        except Exception as e:  # málo pamäte na grafickej karte → procesor
            say(f"  grafická karta zlyhala ({type(e).__name__}), skúšam procesor…")
            dev = "cpu"
            model = whisperx.load_model(args.whisper, dev, compute_type="int8", language=args.jazyk)
            result = model.transcribe(audio, batch_size=4, language=args.jazyk)
        del model
        free_gpu()
        align_model, meta = whisperx.load_align_model(language_code=args.jazyk, device=dev)
        aligned = whisperx.align(result["segments"], align_model, meta, audio, dev, return_char_alignments=True)
        del align_model
        free_gpu()
        save_json(cache, {"segments": aligned["segments"]})

    txt = OUT_DIR / f"{args.id}.txt"
    if txt.exists():  # správny text z editora → zarovnať ten
        segs, line_of, stats = text_segments(txt.read_text(encoding="utf-8"), aligned["segments"], len(audio) / 16000)
        align_model, meta = whisperx.load_align_model(language_code=args.jazyk, device=dev)
        aligned = whisperx.align(segs, align_model, meta, audio, dev, return_char_alignments=True)
        del align_model
        free_gpu()
        say(f"  vložený text: {stats['riadkov']} riadkov, {stats['slov']} slov, "
            f"{stats['zhoda_%']} % slov sa zhoduje s prepisom, {stats['bez_casu']} úsekov bez času z prepisu")
    else:
        line_of = list(range(len(aligned["segments"])))

    # slová so zoznamom písmen a ich časov; riadky = segmenty prepisu
    words = []
    for si, seg in enumerate(aligned["segments"]):
        chars = [c for c in seg.get("chars", []) if c.get("char", " ").strip()]
        ci = 0
        for w in seg.get("words", []):
            text = w.get("word", "").strip()
            if not _norm(text):  # „♪“ a iné symboly bez písmen – artefakt prepisu, nie spev
                continue
            wc = []
            for ch in text:
                while ci < len(chars) and chars[ci]["char"] != ch:
                    ci += 1
                if ci < len(chars):
                    wc.append({"c": ch, "s": chars[ci].get("start")})
                    ci += 1
                else:
                    wc.append({"c": ch, "s": None})
            words.append({"w": text, "s": w.get("start"), "e": w.get("end"), "seg": line_of[si], "chars": wc})
    save_json(d / "slova.json", words)
    timed = sum(1 for w in words if w["s"] is not None)
    say(f"  {len(words)} slov v {len(aligned['segments'])} riadkoch, s časom {timed} ({dev})")


# ---------------------------------------------------------------- 5. akordy
ROOTS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]


def chord_templates():
    names, temps = [], []
    for r in range(12):
        for q, iv in (("", (0, 4, 7)), ("m", (0, 3, 7))):
            t = np.zeros(12)
            for k, w in zip(iv, (1.0, 0.8, 0.9)):
                t[(r + k) % 12] = w
            names.append(ROOTS[r] + q)
            temps.append(t / np.linalg.norm(t))
    return names, np.array(temps)


def key_profile(chroma_sum):
    """Tónina podľa Krumhansla: vráti (koreň, je_mol)."""
    maj = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
    mnr = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
    best = None
    for r in range(12):
        for minor, prof in ((False, maj), (True, mnr)):
            c = np.corrcoef(np.roll(prof, r), chroma_sum)[0, 1]
            if best is None or c > best[0]:
                best = (c, r, minor)
    return best[1], best[2]


def step_akordy(d, args):
    import librosa

    doby = load_json(d / "doby.json")
    beats = np.array(doby["beats"])
    down = set(np.round(doby["downbeats"], 3))
    y, sr = librosa.load(str(d / "sprievod.wav"), sr=22050, mono=True)
    hop = 512
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=hop, bins_per_octave=36)
    t = librosa.frames_to_time(np.arange(chroma.shape[1]), sr=sr, hop_length=hop)

    # chroma pre každú dobu (medián cez dobu)
    edges = np.append(beats, beats[-1] + np.median(np.diff(beats)))
    B = np.zeros((len(beats), 12))
    for i in range(len(beats)):
        m = (t >= edges[i]) & (t < edges[i + 1])
        if m.any():
            B[i] = np.median(chroma[:, m], axis=1)
    energy = B.sum(1)
    Bn = B / (np.linalg.norm(B, axis=1, keepdims=True) + 1e-9)

    names, T = chord_templates()
    sim = Bn @ T.T  # (doby, 24)

    # tónina → akordy mimo nej sú menej pravdepodobné
    root, minor = key_profile(B.sum(0))
    tonic_major = (root + 3) % 12 if minor else root
    diatonic = {(tonic_major + s) % 12: q for s, q in ((0, ""), (2, "m"), (4, "m"), (5, ""), (7, ""), (9, "m"))}
    if minor:
        diatonic_extra = {((root + 7) % 12, "")}  # durová dominanta v mole
    else:
        diatonic_extra = set()
    prior = np.array([0.0 if (ROOTS.index(n.rstrip("m")) in diatonic and diatonic[ROOTS.index(n.rstrip("m"))] == ("m" if n.endswith("m") else ""))
                      or (ROOTS.index(n.rstrip("m")), "m" if n.endswith("m") else "") in diatonic_extra else -0.08
                      for n in names])
    score = sim + prior

    # Viterbi: akord sa mení radšej na začiatku taktu, menej na 3. dobe, zriedka inde
    beta = 25.0
    emit = beta * score
    n, k = emit.shape
    stay = np.full(n, np.log(0.97))
    for i in range(n):
        if round(beats[i], 3) in down:
            stay[i] = np.log(0.55)
    for i in range(1, n):
        if stay[i] == np.log(0.97) and i >= 2 and round(beats[i - 2], 3) in down:
            stay[i] = np.log(0.8)  # 3. doba v 4/4
    dp = emit[0].copy()
    back = np.zeros((n, k), dtype=int)
    for i in range(1, n):
        move = np.log((1 - np.exp(stay[i])) / (k - 1))
        best_prev = dp.argmax()
        cand_stay = dp + stay[i]
        cand_move = dp[best_prev] + move
        back[i] = np.where(cand_stay >= cand_move, np.arange(k), best_prev)
        dp = np.maximum(cand_stay, cand_move) + emit[i]
    path = [int(dp.argmax())]
    for i in range(n - 1, 0, -1):
        path.append(int(back[i][path[-1]]))
    path.reverse()

    quiet = energy < 0.15 * np.median(energy)
    chords = [None if quiet[i] else names[c] for i, c in enumerate(path)]
    key = ROOTS[root] + ("m" if minor else "")
    save_json(d / "akordy.json", {"key": key, "per_beat": chords})
    changes = sum(1 for a, b in zip(chords, chords[1:]) if a != b)
    used = sorted({c for c in chords if c})
    say(f"  tónina {key}, {len(used)} rôznych akordov ({' '.join(used)}), {changes} zmien")


# ---------------------------------------------------------------- 6. pieseň
VOWELS = set("aáäeéiíoóôuúyý")
SYLL_CONS = set("rŕlĺ")  # slabikotvorné spoluhlásky (vlk, prst)
ONSET = set("bcdfghkptvzčďšťž")  # pred r/l tvoria začiatok slabiky (kr, pl, chr…)


def strip_acc(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")


def syllables(word):
    """Jednoduché slovenské delenie na slabiky: jadro = samohláska (dvojhlásky ia/ie/iu/ô
    ako jedna), alebo r/l medzi spoluhláskami. Spoluhlásky medzi jadrami: jedna ide
    do ďalšej slabiky, z viacerých ostane prvá pri predchádzajúcej."""
    low = word.lower()
    letters = [i for i, c in enumerate(low) if c.isalpha()]
    if not letters:
        return [word]
    nuclei = []
    i = 0
    while i < len(low):
        c = low[i]
        if c in VOWELS:
            j = i + 1
            if c == "i" and j < len(low) and low[j] in "aeu":
                j += 1  # dvojhláska ia, ie, iu
            elif c == "a" and j < len(low) and low[j] == "u":
                j += 1  # au
            nuclei.append((i, j))
            i = j
            continue
        if c in SYLL_CONS:
            prev_v = i > 0 and low[i - 1] in VOWELS
            next_v = i + 1 < len(low) and low[i + 1] in VOWELS
            after_v = i >= 2 and low[i - 2] in VOWELS  # jab-lko: l patrí k spoluhláskam
            if not prev_v and not next_v and not after_v and i > 0 and low[i - 1].isalpha():
                nuclei.append((i, i + 1))
        i += 1
    if len(nuclei) <= 1:
        return [word]
    cuts = []
    for (a0, a1), (b0, b1) in zip(nuclei, nuclei[1:]):
        cons = [k for k in range(a1, b0) if low[k].isalpha()]
        if len(cons) <= 1:
            cuts.append(a1)
        elif low[b0 - 1] in "rl" and low[b0 - 2] in ONSET:
            # spoluhláska + r/l začína slabiku: vy-krú-caj, za-chrá-niť
            cuts.append(b0 - 3 if low[b0 - 3:b0 - 1] == "ch" else b0 - 2)
        else:
            cuts.append(cons[1] if low[cons[0]:cons[0] + 2] != "ch" else cons[0] + 2 if len(cons) > 2 else cons[0])
    parts, start = [], 0
    for c in cuts:
        parts.append(word[start:c])
        start = c
    parts.append(word[start:])
    return [p for p in parts if p]


def syllable_times(w):
    """Začiatok každej slabiky: čas jej prvého písmena (z WhisperX), inak pomerne v rámci slova."""
    sylls = syllables(w["w"])
    s, e = w["s"], w["e"]
    out, pos = [], 0
    for k, syl in enumerate(sylls):
        t = None
        for ch in w["chars"][pos:pos + len(syl)]:
            if ch["s"] is not None:
                t = ch["s"]
                break
        if t is None and s is not None and e is not None:
            t = s + (e - s) * k / len(sylls)
        out.append((syl, t))
        pos += len(syl)
    if out and s is not None:
        out[0] = (out[0][0], s)
    return out


def step_piesen(d, args):
    doby = load_json(d / "doby.json")
    words = load_json(d / "slova.json")
    ak = load_json(d / "akordy.json")
    beats = np.array(doby["beats"])
    down = np.array(doby["downbeats"])
    chords_beat = ak["per_beat"]

    # takty = úseky medzi začiatkami taktov; metrum = najčastejší počet dôb v takte
    bidx = np.searchsorted(beats, down - 1e-3)
    counts = np.diff(bidx)
    meter = int(np.bincount(counts).argmax()) if len(counts) else 4
    if meter not in (2, 3, 4, 6):
        meter = 4
    # Detektor niekedy dá začiatok taktu každé 2 doby (takty sa potom javia „dvakrát rýchlejšie“).
    # Doby sú spoľahlivé, metrum je v piesni stále → začiatky taktov = každá meter-tá doba,
    # s fázou, na ktorej sa detektor zhoduje najčastejšie.
    phase = int(np.bincount(bidx % meter, minlength=meter).argmax())
    irregular = int(np.sum(counts != meter))
    down = beats[phase::meter]
    bidx = np.searchsorted(beats, down - 1e-3)
    spb = 2
    spm = meter * spb

    # sloty: každá doba rozdelená na dve osminy (časy z reálnych dôb, nie z priemerného tempa)
    measures = []  # {start, slots:[časy], beat_idx:[index doby pre každú dobu]}
    for k in range(len(down) - 1):
        bi = [i for i in range(bidx[k], bidx[k + 1])]
        t0, t1 = down[k], down[k + 1]
        if len(bi) == meter:
            bt = list(beats[bi]) + [t1]
        else:  # nezvyčajný počet dôb → rovnomerne
            bt = list(np.linspace(t0, t1, meter + 1))
            bi = [int(np.argmin(abs(beats - x))) for x in bt[:-1]]
        slots = []
        for j in range(meter):
            for s in range(spb):
                slots.append(bt[j] + (bt[j + 1] - bt[j]) * s / spb)
        measures.append({"start": t0, "end": t1, "slots": slots, "beat_idx": bi,
                         "lyrics": [""] * spm, "chord": [None] * meter, "line_start": False})
    all_slots = np.array([t for m in measures for t in m["slots"]])

    # slabiky → najbližší slot; ak je obsadený, posun na ďalší voľný
    syl_count = 0
    first_slot_of_seg = {}
    taken = {}
    for w in words:
        for k, (syl, t) in enumerate(syllable_times(w)):
            if t is None:
                continue
            g = int(np.argmin(abs(all_slots - t)))
            while g in taken and g + 1 < len(all_slots) and all_slots[g + 1] - t < 0.6:
                g += 1
            text = syl + ("-" if k < len(syllables(w["w"])) - 1 else "")
            if g in taken:
                taken[g] += text  # nezmestí sa → pripojí sa k predchádzajúcej
            else:
                taken[g] = text
            first_slot_of_seg.setdefault(w["seg"], g)
            syl_count += 1
    for g, text in taken.items():
        measures[g // spm]["lyrics"][g % spm] = text

    # riadky: začínajú taktom s prvou slabikou riadku (predtaktie na poslednej dobe → ďalší takt)
    for g in first_slot_of_seg.values():
        mi = g // spm
        if g % spm >= spm - spb and mi + 1 < len(measures):
            mi += 1
        measures[mi]["line_start"] = True

    # akordy: z dôb; zapisuje sa len zmena
    prev = None
    for m in measures:
        for j, bi in enumerate(m["beat_idx"]):
            c = chords_beat[bi] if bi < len(chords_beat) else None
            if c and c != prev:
                m["chord"][j] = c
                prev = c

    # orezanie: od 2 taktov pred prvým spevom (alebo od prvého akordu) po 1 takt po poslednom
    sung = [i for i, m in enumerate(measures) if any(m["lyrics"])]
    first = max(0, sung[0] - 2) if sung else 0
    last = min(len(measures) - 1, sung[-1] + 1) if sung else len(measures) - 1
    kept = measures[first:last + 1]
    # akord platný na začiatku orezania
    if kept and not kept[0]["chord"][0]:
        start_beat = kept[0]["beat_idx"][0]
        before = [c for c in chords_beat[:start_beat + 1] if c]
        if before:
            kept[0]["chord"][0] = before[-1]

    # sekcie: dlhšie úseky bez spevu sú medzihry; riadky max. 4 takty
    sections, cur, line = [], None, []
    instr_run = 0

    def flush_line():
        nonlocal line
        if line:
            cur["lines"].append(line)
            line = []

    part = 0
    for i, m in enumerate(kept):
        vocal = any(m["lyrics"])
        instr_run = 0 if vocal else instr_run + 1
        new_instr = not vocal and instr_run == 1 and all(not any(x["lyrics"]) for x in kept[i:i + 2])
        if cur is None or (new_instr and cur["vocal"]) or (vocal and not cur["vocal"]):
            flush_line()
            if vocal:
                part += 1
            name = ("Úvod" if not sections else "Záver" if i >= len(kept) - 2 else "Medzihra") if not vocal else f"{part}. časť"
            cur = {"name": name, "vocal": vocal, "lines": []}
            sections.append(cur)
        elif m["line_start"] or len(line) >= 4:
            flush_line()
        meas = {}
        if any(m["chord"]):
            meas["chord"] = [c or "" for c in m["chord"]]
        if vocal:
            meas["lyrics"] = m["lyrics"]
        line.append(meas)
    flush_line()
    for s in sections:
        del s["vocal"]

    ibi = np.median(np.diff(beats))
    patterns = {4: "D.DU.UDU", 3: "D.DUDU", 2: "D.DU", 6: "D.DUDUD.DUDU"}
    song = {
        "id": args.id,
        "title": args.nazov or args.id,
        "artist": args.interpret or "",
        "key": ak["key"],
        "notation": "intl",
        "bpm": int(round(60 / ibi)),
        "beatsPerMeasure": meter,
        "slotsPerBeat": spb,
        "note": "Automatická analýza nahrávky – text, rytmus aj akordy môžu mať chyby.",
        "patterns": {"zaklad": patterns.get(meter, "D.DU" * meter)},
        "strum": "zaklad",
        "sections": sections,
        # časy v nahrávke: začiatky taktov a každá doba – na prehrávanie s originálom
        "timing": {"measureStarts": [round(m["start"], 3) for m in kept],
                   "beats": [round(t, 3) for m in kept for t in m["slots"][::spb]],
                   "end": round(kept[-1]["end"], 3)},
    }
    OUT_DIR.mkdir(exist_ok=True)
    song["audio"] = export_audio(d, args.id)
    out = OUT_DIR / f"{args.id}.js"
    if out.exists():  # predošlá verzia (napr. s ručnými úpravami z editora)
        shutil.copyfile(out, OUT_DIR / f"{args.id}.js.bak")
    js = ("// Vygenerované programom analyza/analyzuj.py – súkromné, nepatrí do gitu.\n"
          "window.SONGS = window.SONGS || [];\nwindow.SONGS.push(" + json.dumps(song, ensure_ascii=False, indent=1) + ");\n")
    (OUT_DIR / f"{args.id}.js").write_text(js, encoding="utf-8")
    # zoznam všetkých súkromných piesní pre index.html
    allf = sorted(p for p in OUT_DIR.glob("*.js") if p.name != "vsetky.js")
    (OUT_DIR / "vsetky.js").write_text("".join(p.read_text(encoding="utf-8") for p in allf), encoding="utf-8")

    report = {
        "metrum": f"{meter}/4", "tempo": song["bpm"], "taktov": len(kept),
        "sekcie": [f"{s['name']} ({sum(len(l) for l in s['lines'])} t.)" for s in sections],
        "slabik": syl_count, "zlucene_slabiky": syl_count - len(taken),
        "slov_bez_casu": sum(1 for w in words if w["s"] is None),
        "tempo_rozptyl_%": round(float(np.std(np.diff(beats)) / ibi * 100), 1),
        "opravene_nepravidelne_takty": irregular,
    }
    save_json(d / "report.json", report)
    say("  " + json.dumps(report, ensure_ascii=False))
    say(f"  uložené: songs-private/{args.id}.js")


def export_audio(d, sid):
    """Nahrávka a sprievod bez spevu ako AAC (.m4a) vedľa súboru piesne – pre prehrávanie v Spevníku."""
    ffmpeg = find_ffmpeg()
    out = {}
    for key, src, name in (("full", "piesen.wav", f"{sid}.m4a"), ("karaoke", "sprievod.wav", f"{sid}-sprievod.m4a")):
        dst = OUT_DIR / name
        if not dst.exists() or dst.stat().st_mtime < (d / src).stat().st_mtime:
            subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-i", str(d / src),
                            "-c:a", "aac", "-b:a", "160k", str(dst)], check=True)
        out[key] = f"songs-private/{name}"
    return out


# ---------------------------------------------------------------- hlavný program
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("id", help="krátky názov bez medzier, napr. moja-piesen")
    ap.add_argument("--url")
    ap.add_argument("--audio")
    ap.add_argument("--nazov")
    ap.add_argument("--interpret")
    ap.add_argument("--jazyk", default="sk")
    ap.add_argument("--whisper", default="large-v3-turbo", help="model prepisu (large-v3-turbo, medium…)")
    ap.add_argument("--znova", nargs="*", default=[], choices=STEPS, help="kroky, ktoré sa majú prepočítať")
    args = ap.parse_args()

    d = DATA / args.id
    d.mkdir(parents=True, exist_ok=True)
    # názov a interpret sa pamätajú – pri ďalšom behu ich netreba zadávať
    meta = load_json(d / "meta.json") if (d / "meta.json").exists() else {}
    old_js = OUT_DIR / f"{args.id}.js"
    if not meta and old_js.exists():  # staršie behy: z hotového súboru piesne
        m = re.search(r'"title": (".*?"),\s*"artist": (".*?")', old_js.read_text(encoding="utf-8"))
        if m:
            meta = {"nazov": json.loads(m.group(1)), "interpret": json.loads(m.group(2))}
    args.nazov = args.nazov or meta.get("nazov")
    args.interpret = args.interpret or meta.get("interpret")
    save_json(d / "meta.json", {k: v for k, v in (("nazov", args.nazov), ("interpret", args.interpret)) if v})
    txt = OUT_DIR / f"{args.id}.txt"
    if txt.exists() and (d / "slova.json").exists() and txt.stat().st_mtime > (d / "slova.json").stat().st_mtime:
        say("[slova] vložený text je novší – zarovnám ho k nahrávke")
        (d / "slova.json").unlink()
    outputs = {"zvuk": "piesen.wav", "stopy": "spev.wav", "doby": "doby.json", "slova": "slova.json",
               "akordy": "akordy.json", "piesen": None}
    for step in STEPS:
        out = outputs[step]
        if out and (d / out).exists() and step not in args.znova:
            say(f"[{step}] hotové skôr")
            continue
        say(f"[{step}]")
        globals()[f"step_{step}"](d, args)


if __name__ == "__main__":
    main()
