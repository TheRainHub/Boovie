"""Narrate a marked-up chapter with a cast of voices (Qwen3-TTS, Apache-2.0) and time every phrase.

  python voice.py design <work-dir>            make each character's reference voice from its description
  python voice.py speak  <work-dir> 01 [...]   narrate chapters
  python voice.py build  <work-dir> 01 [...]   mix: <work-dir>/NN.wav and NN.cues.json

Markup: paragraphs apart by blank lines, {X} switches the speaker (cast.json), {{shown|spoken}} for numbers and
abbreviations. A phrase is kept once speech recognition hears its words; otherwise it is said again (up to TRIES).
"""
import hashlib, json, re, sys, time
from pathlib import Path
import numpy as np
import soundfile as sf

HERE = Path(__file__).parent
CAST = json.loads((HERE / "cast.json").read_text(encoding="utf-8"))
SR = 24000
TRIES = 4
BASE = "Qwen/Qwen3-TTS-12Hz-0.6B-Base"
DESIGN = "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign"
MAX = 230  # characters said in one go


def parse(path: Path):
    """→ title, [paragraph: [(speaker, shown, spoken)]]"""
    head, *blocks = re.split(r"\n\s*\n", path.read_text(encoding="utf-8").strip())
    paras = []
    for b in blocks:
        parts = re.split(r"\{([A-Z])\}", b.replace("\n", " "))
        segs = []
        for who, raw in zip(parts[1::2], parts[2::2]):
            for piece in phrases(raw):
                shown = re.sub(r"\{\{(.*?)\|(.*?)\}\}", r"\1", piece)
                spoken = re.sub(r"\{\{(.*?)\|(.*?)\}\}", r"\2", piece)
                spoken = re.sub(r"^[\s—–-]+", "", spoken).replace("«", "").replace("»", "").replace("„", "").replace("“", "").strip()
                segs.append((who, shown, spoken))
        paras.append(segs)
    return head.lstrip("# ").strip(), paras


def phrases(raw: str):
    """Sentences, short ones joined; the pieces add up to `raw` exactly."""
    masked = re.sub(r"\{\{.*?\}\}", lambda m: "x" * len(m[0]), raw)
    cuts = [m.end() for m in re.finditer(r"[.!?…]+[»“]?\s+(?=[—«„А-ЯЁA-Zx])", masked)] + [len(raw)]
    out, at = [], 0
    for c in cuts:
        piece = raw[at:c]
        if out and (len(out[-1]) < 45 or len(piece) < 25) and len(out[-1]) + len(piece) < MAX:
            out[-1] += piece
        else:
            out.append(piece)
        at = c
    return [p for p in out if re.search(r"\w", p)] if len(out) > 1 else out


def words(s: str):
    return re.findall(r"[а-яa-z0-9]+", s.lower().replace("ё", "е"))


def load(name, device="cuda:0"):
    """Full precision: in half precision the model overflows on the GTX 16xx."""
    import torch
    from qwen_tts import Qwen3TTSModel
    torch.manual_seed(7)
    model = Qwen3TTSModel.from_pretrained(name, device_map=device, dtype=torch.float32, attn_implementation="sdpa")
    if device != "cpu":
        # The table of words is a third of the model and read once per phrase: it stays in ordinary memory, so that
        # the rest and its working space fit on a 6 GB card.
        table = model.model.talker.get_text_embeddings().to("cpu")
        look_up = table.forward
        table.forward = lambda ids: look_up(ids.cpu()).to(device)
        # The sound is made one phrase at a time (a whole batch overflows the card into ordinary memory, 20 times
        # slower), and of the reference only the last frames, which the phrase's beginning leans on.
        codec = model.model.speech_tokenizer
        whole = codec.decode

        def decode(items):
            torch.cuda.empty_cache()
            out = []
            for it in items:
                skip = max(0, model.ref_frames - 25)
                wavs, sr = whole([{"audio_codes": it["audio_codes"][skip:]}])
                out.append(np.concatenate([np.zeros(skip * SR * 2 // 25, dtype=np.float32), wavs[0]]))
            return out, sr

        codec.decode = decode
        torch.cuda.empty_cache()
        print(f"on the card: {torch.cuda.memory_allocated() / 1e9:.1f} GB", flush=True)
    return model


def design(work: Path):
    import torch
    out = work / "voices"
    out.mkdir(parents=True, exist_ok=True)
    model = load(DESIGN, "cpu")  # 7 GB: more than the card has
    for name, v in CAST["voices"].items():
        if (out / f"{name}.wav").exists():
            continue
        # The model may give a man a shriek: takes are made until one is as high as the character should be.
        lo, hi = v["hz"]
        best = None
        for take in range(5):
            torch.manual_seed(100 + take)
            t = time.time()
            wavs, sr = model.generate_voice_design(text=v["text"], language="Russian", instruct=v["instruct"])
            hz = pitch(wavs[0], sr)
            print(f"{name} take {take}: {hz:.0f} Hz of {lo}-{hi}, {len(wavs[0]) / sr:.1f}s in {time.time() - t:.0f}s", flush=True)
            miss = max(lo / hz, hz / hi, 1)
            if best is None or miss < best[0]:
                best = (miss, wavs[0], sr)
            if miss == 1:
                break
        sf.write(out / f"{name}.wav", best[1], best[2])
        print(f"{name}: {'in range' if best[0] == 1 else 'OUT OF RANGE'}", flush=True)


def pitch(x, sr):
    """The middle pitch of the voice, Hz."""
    import librosa
    x = librosa.resample(np.asarray(x, dtype=np.float32), orig_sr=sr, target_sr=16000)
    f, voiced, _ = librosa.pyin(x, fmin=55, fmax=450, sr=16000, frame_length=1024)
    return float(np.median(f[voiced])) if voiced.any() else 1.0


def key(voice, spoken):
    return hashlib.sha1(f"{voice}|{spoken}".encode()).hexdigest()[:16]


def trim(x, sr):
    hop = sr // 100
    env = np.array([np.abs(x[i:i + hop]).max() for i in range(0, len(x), hop)] or [0])
    loud = np.flatnonzero(env > 0.012)
    if not len(loud):
        return x[:0]
    return x[max(0, loud[0] * hop - sr // 25): min(len(x), (loud[-1] + 1) * hop + sr // 12)]


def batches(todo):
    """Phrases of one voice and of like length together: as many as the card holds (about 1000 characters)."""
    out = []
    for voice, text in sorted(todo, key=lambda x: (x[0], len(x[1]))):
        last = out[-1] if out else None
        if last and last[0] == voice and len(last[1]) < 12 and len(text) * (len(last[1]) + 1) <= 1000:
            last[1].append(text)
        else:
            out.append((voice, [text]))
    return out


EAR = None


def judge(text, x, sr, hz):
    """How far the words heard are from the words meant (0: the same), and what was heard. Runs in a process of its
    own: the recognizer's CUDA libraries and PyTorch's do not get along in one."""
    global EAR
    from rapidfuzz.distance import Levenshtein
    if EAR is None:
        from faster_whisper import WhisperModel
        EAR = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=4)
    if len(x) < sr // 5:
        return 9.0, ""
    res = EAR.transcribe(np.interp(np.arange(0, len(x), sr / 16000), np.arange(len(x)), x).astype(np.float32), language="ru", beam_size=2)[0]
    heard = " ".join(s.text for s in res)
    a, b = "".join(words(text)), "".join(words(heard))
    pace = len(a) / (len(x) / sr)
    bad = Levenshtein.normalized_distance(a, b)
    if len(a) > 20:
        # Right words, but gabbled, dragged out or in somebody else's voice.
        bad += 0 if 7 < pace < 24 else 0.3
        bad += 0 if hz[0] * 0.75 < pitch(x, sr) < hz[1] * 1.4 else 0.1
    return bad, heard


def speak(work: Path, chapters):
    from concurrent.futures import ProcessPoolExecutor
    out = work / "phrases"
    out.mkdir(parents=True, exist_ok=True)
    todo = []
    for n in chapters:
        title, paras = parse(HERE / f"{n}.txt")
        todo += [("watson", title)] + [(CAST[w]["voice"], s) for p in paras for w, _, s in p]
    todo = [(v, s) for v, s in dict.fromkeys(todo) if not (out / f"{key(v, s)}.json").exists()]
    if not todo:
        return
    model = load(BASE)
    prompts, best, made, t0 = {}, {}, 0.0, time.time()

    def keep(voice, text, x, sr, n, verdict):
        bad, heard = verdict
        k = (voice, text)
        if k not in best or bad < best[k][0]:
            best[k] = (bad, x, sr, heard)
        if best[k][0] >= 0.08 and n < TRIES:
            return k
        bad, x, sr, heard = best[k]
        if not len(x):
            print("SILENT", text, flush=True)
            return None
        f = key(voice, text)
        sf.write(out / f"{f}.wav", x, sr)
        (out / f"{f}.json").write_text(json.dumps({"voice": voice, "text": text, "heard": heard, "err": round(bad, 3), "tries": n}, ensure_ascii=False), encoding="utf-8")
        if bad >= 0.12:
            print(f"  <<< {voice} {bad:.2f}: {text} // {heard}", flush=True)
        return None

    # The ear (processor) checks one batch while the mouth (graphics card) says the next.
    with ProcessPoolExecutor(1) as pool:
        for n in range(1, TRIES + 1):
            checks, again, done = [], [], 0
            for voice, texts in batches(todo):
                if voice not in prompts:
                    x, sr = sf.read(work / "voices" / f"{voice}.wav", dtype="float32")
                    prompts[voice] = model.create_voice_clone_prompt(ref_audio=(x, sr), ref_text=CAST["voices"][voice]["text"])
                model.ref_frames = prompts[voice][0].ref_code.shape[0]
                wavs, sr = model.generate_voice_clone(text=texts, language=["Russian"] * len(texts), voice_clone_prompt=prompts[voice] * len(texts),
                                                      max_new_tokens=int(60 + max(map(len, texts)) * 1.6))
                for text, w in zip(texts, wavs):
                    x = trim(np.asarray(w, dtype=np.float32), sr)
                    made += len(x) / sr
                    checks.append((voice, text, x, sr, n, pool.submit(judge, text, x, sr, CAST["voices"][voice]["hz"])))
                done += len(texts)
                el = time.time() - t0
                print(f"try {n} {voice} x{len(texts)} · {done}/{len(todo)} · {made:.0f}s in {el:.0f}s (rtf {el / max(made, 1):.2f})", flush=True)
                # What has been checked is on the disk at once: a run cut short goes on from there.
                while checks and checks[0][-1].done():
                    *c, verdict = checks.pop(0)
                    again.append(keep(*c, verdict.result()))
            again += [keep(*c, verdict.result()) for *c, verdict in checks]
            todo = [k for k in again if k]
            print(f"try {n}: {len(todo)} to say again, {time.time() - t0:.0f}s", flush=True)
            if not todo:
                break


def build(work: Path, chapters):
    for n in chapters:
        title, paras = parse(HERE / f"{n}.txt")
        track, cues, at = [], [], 0
        gains = {}

        def add(voice, spoken):
            nonlocal at
            x, sr = sf.read(work / "phrases" / f"{key(voice, spoken)}.wav", dtype="float32")
            assert sr == SR
            rms = np.sqrt(np.mean(x[np.abs(x) > 0.01] ** 2))
            x = x * min(0.075 / rms, 0.93 / np.abs(x).max())
            track.append(x)
            a = at
            at += len(x)
            return a / SR, at / SR

        def rest(sec):
            nonlocal at
            track.append(np.zeros(int(sec * SR), dtype=np.float32))
            at += int(sec * SR)

        rest(0.4)
        a, b = add("watson", title)
        cues.append({"p": -1, "who": "N", "text": title, "from": a, "to": b})
        rest(1.1)
        for pi, segs in enumerate(paras):
            for si, (who, shown, spoken) in enumerate(segs):
                if si:
                    # Changing to «сказал Холмс» and back is quick; between sentences there is a breath.
                    rest(0.22 if who != segs[si - 1][0] else 0.32)
                a, b = add(CAST[who]["voice"], spoken)
                cues.append({"p": pi, "who": who, "text": shown, "from": round(a, 2), "to": round(b, 2)})
            rest(0.55)
        rest(1.0)
        sf.write(work / f"{n}.wav", np.concatenate(track), SR, subtype="PCM_16")
        (work / f"{n}.cues.json").write_text(json.dumps({"title": title, "duration": at / SR, "cues": cues}, ensure_ascii=False, indent=0), encoding="utf-8")
        print(n, f"{at / SR / 60:.1f} min, {len(cues)} phrases")


if __name__ == "__main__":
    cmd, work, *rest_ = sys.argv[1:]
    if sys.platform == "win32":
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)  # no falling asleep from idleness while this runs
    {"design": lambda: design(Path(work)), "speak": lambda: speak(Path(work), rest_), "build": lambda: build(Path(work), rest_)}[cmd]()
