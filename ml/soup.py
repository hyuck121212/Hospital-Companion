"""학습한 가중치와 원모델(whisper-base)을 섞어 과적합을 줄인다(WiSE-FT, model soup). 비율은 검증 자료로만 고른다.

검증: 합성 명령(화자 F4 M4) + 학습 문형에 없는 새 말투(화자 F4 M4, 아래 PHRASES) + 실제 음성(학습에 없는 화자 6명).
사용: python -m ml.soup make | search [학습1 학습2] | save 이름 가중치1 가중치2 [학습1 학습2]
"""
import json
import pathlib
import random
import shutil
import sys

import numpy as np
import soundfile as sf

from .commands import BUSES, DEPTS, T, hospital_split, ro
from .eval_asr import ROOT, cer, decode_audio, hear, norm

PHRASES = ["{h} 가려면 뭐 타야 해요", "오늘 {h} 문 열었나요", "{h}{ro} 데려다줘", "나 {h} 가야 되는데 길을 몰라", "{h} 번호 좀 눌러 줘요", "{h} 접수하고 싶은데요", "{h} 토요일에도 하나요", "{h}까지 얼마나 걸려요",
           "{b}번 버스 지나갔어요", "{b}번 타면 되나요", "어느 {d}가 제일 가까워요", "{d} 진료 보러 가야 돼요", "좀 크게 말해 주세요", "소리가 안 들려요", "이제 어디로 가요", "여기서 내려야 돼요", "화장실은 어디 있어요", "우리 집까지 어떻게 가요",
           "아직 안 탔어요", "버스가 안 와요", "내렸어요 다음은요", "말 좀 그만해요", "처음으로 돌아가 줘", "그 병원 말고 다른 병원이요"]
D = ROOT / "ml/audio/dev"
SRC = ROOT / "data/cache/models/src/whisper-base"


def make():
    from .tts import TTS, elder, mix, number_words
    D.mkdir(parents=True, exist_ok=True); tts, rows, rnd = TTS(), [], random.Random(41)
    known = {norm(s) for a, b in T.values() for s in a + b}; names = [h for h, _ in hospital_split()["val"]]; rnd.shuffle(names)
    for i, p in enumerate(PHRASES * 2):
        h = names[i % len(names)]; t = p.replace("{h}{ro}", h + ro(h)).replace("{h}", h).replace("{b}", rnd.choice(BUSES)).replace("{d}", rnd.choice(DEPTS))
        assert norm(p) not in known
        cond = ("clean", "elder_sim", "noisy", "elder_sim_noisy")[(i + i // len(PHRASES)) % 4]
        w = tts(number_words(t), ("F4", "M4")[i // len(PHRASES)], rnd.uniform(0.68, 0.85) if "elder" in cond else 1.0, seed=i)
        if "elder" in cond:
            w = elder(w, rnd)
        w = np.concatenate([np.zeros(5000, np.float32), w, np.zeros(5000, np.float32)])
        if "noisy" in cond:
            w = mix(w, rnd.uniform(3, 15), rnd)
        sf.write(D / f"{i:03}.wav", np.clip(w / np.abs(w).max() * 0.7, -1, 1), 16000, subtype="PCM_16"); rows.append(dict(text=t, condition=cond, file=f"{i:03}.wav"))
    (D / "index.json").write_text(json.dumps(rows, ensure_ascii=False, indent=0), encoding="utf-8"); print(len(rows))


RUNS = ("base-full", "base-dec")  # 섞을 두 학습. 명령줄 끝에 이름 두 개를 주면 바뀐다


def blend(full, dec):
    """원모델 + full*(첫째 학습 - 원모델) + dec*(둘째 학습 - 원모델)"""
    from safetensors.numpy import load_file
    base, a, b = (load_file(str(p / "model.safetensors")) for p in (SRC, ROOT / f"ml/runs/{RUNS[0]}/best", ROOT / f"ml/runs/{RUNS[1]}/best"))
    k = lambda d, n: d[n if n in d else n.removeprefix("model.")].astype(np.float32)
    return {n: k(base, n) + full * (a[n].astype(np.float32) - k(base, n)) + dec * (b[n].astype(np.float32) - k(base, n)) for n in a}


def save(name, full, dec):
    from safetensors.numpy import save_file
    out = ROOT / f"ml/runs/{name}/best"; out.mkdir(parents=True, exist_ok=True)
    for f in (ROOT / f"ml/runs/{RUNS[0]}/best").iterdir():
        if f.name != "model.safetensors":
            shutil.copy(f, out / f.name)
    save_file(blend(full, dec), str(out / "model.safetensors"), metadata=dict(format="pt"))
    (ROOT / f"ml/runs/{name}/log.json").write_text(json.dumps(dict(kind="soup", runs=RUNS, weights=[full, dec])), encoding="utf-8")


def search(threads=6):
    import tempfile
    from faster_whisper import WhisperModel
    from .export_asr import ct2
    from .train_asr import common_voice, synthetic, zeroth
    seen = {norm(r["text"]) for r in synthetic("train")}
    data = [dict(r, set="synthetic") for r in synthetic("val") if norm(r["text"]) not in seen]
    data += [dict(text=r["text"], audio=decode_audio(str(D / r["file"])), set="new_phrase") for r in json.loads((D / "index.json").read_text(encoding="utf-8"))]
    data += [dict(r, set="real") for r in common_voice()[1] + zeroth(1)[1]]
    f = ROOT / ("data/eval/soup_search.json" if RUNS[0] == "base-full" else f"data/eval/soup_search_{RUNS[0]}.json"); done = json.loads(f.read_text(encoding="utf-8")) if f.exists() else []
    first = [(0, 0), (1, 0), (0, 1), (.8, 0), (.6, 0), (.4, 0), (.5, .5), (.6, .3), (.4, .4), (.3, .3)]
    for full, dec in first if RUNS[0] == "base-full" else [(1, 0), (.9, 0), (.8, 0), (.7, 0), (.6, 0), (.5, 0), (.7, .3), (.5, .3)]:
        if any((x["base_full"], x["base_dec"]) == (full, dec) for x in done):
            continue
        save("soup-tmp", full, dec); ct2("soup-tmp")
        m = WhisperModel(str(ROOT / "data/cache/models/ct2/soup-tmp"), device="cpu", compute_type="int8", cpu_threads=threads); r = {}
        for x in data:
            e, n = cer(x["text"], hear(m, x["audio"], limit=80)); q = r.setdefault(x["set"], [0, 0]); q[0] += min(e, n); q[1] += n
        c = {k: round(a / b, 4) for k, (a, b) in r.items()}
        done.append(dict(base_full=full, base_dec=dec, **c, score=round(sum(c.values()) / 3, 4))); print(json.dumps(done[-1]), flush=True)
        f.write_text(json.dumps(done, indent=1), encoding="utf-8"); del m
    for p in (ROOT / "ml/runs/soup-tmp", ROOT / "data/cache/models/ct2/soup-tmp"):
        shutil.rmtree(p, ignore_errors=True)
    print("선택", min(done, key=lambda x: x["score"]))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) > 3 and not sys.argv[-1][0].isdigit():
        RUNS = tuple(sys.argv[-2:])
    dict(make=make, search=search, save=lambda: save(sys.argv[2], float(sys.argv[3]), float(sys.argv[4])))[sys.argv[1]]()
