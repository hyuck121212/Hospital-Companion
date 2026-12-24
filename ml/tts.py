"""Supertonic-2(OpenRAIL-M) ONNX 한국어 합성으로 화자 분리 음성 세트를 만든다.

학습 화자 F1 F2 F3 M1 M2 M3 / 검증 F4 M4 / 평가 F5 M5. '고령 모사'는 느린 속도·음높이 변화·떨림·쉼을
신호처리로 더한 것으로, 실제 고령 화자 음성이 아니다.
사용: python -m ml.tts train|extra|val|test [조각 조각수]
"""
import json
import pathlib
import random
import re
import sys
from unicodedata import normalize

import numpy as np
import onnxruntime as ort
import soundfile as sf
from scipy import signal

from .commands import corpus, extra_corpus

ROOT = pathlib.Path(__file__).resolve().parents[1]
M = ROOT / "data/cache/models/supertonic2"
VOICES = {"train": ["F1", "F2", "F3", "M1", "M2", "M3"], "extra": ["F1", "F2", "F3", "M1", "M2", "M3"], "val": ["F4", "M4"], "test": ["F5", "M5"]}
SINO = "영 일 이 삼 사 오 육 칠 팔 구".split()


def number_words(text):
    """합성기가 숫자를 흔들리지 않게 읽도록 버스 번호를 한국어로 푼다(정답 문장은 숫자 그대로 둔다)."""
    def sino(m):
        s = m[0]
        if s == "119":
            return "일일구"
        n = int(s)
        if n >= 1000:
            return " ".join(SINO[int(c)] for c in s)
        h, t, u = n // 100, n // 10 % 10, n % 10
        return ("" if h == 0 else ("" if h == 1 else SINO[h]) + "백") + ("" if t == 0 else ("" if t == 1 else SINO[t]) + "십") + (SINO[u] if u or n == 0 else "")
    return re.sub(r"\d+", sino, re.sub(r"(\d)-(\d)", r"\1 다시 \2", text))


class TTS:
    def __init__(self, threads=3):
        o = ort.SessionOptions(); o.intra_op_num_threads = threads
        s = lambda n: ort.InferenceSession(str(M / f"onnx/{n}.onnx"), o, providers=["CPUExecutionProvider"])
        self.dp, self.te, self.ve, self.vo = map(s, ("duration_predictor", "text_encoder", "vector_estimator", "vocoder"))
        c = json.load(open(M / "onnx/tts.json"))
        self.sr, self.chunk = c["ae"]["sample_rate"], c["ae"]["base_chunk_size"] * c["ttl"]["chunk_compress_factor"]
        self.dim = c["ttl"]["latent_dim"] * c["ttl"]["chunk_compress_factor"]
        self.index = json.load(open(M / "onnx/unicode_indexer.json"))
        self.styles = {}

    def style(self, v):
        if v not in self.styles:
            j = json.load(open(M / f"voice_styles/{v}.json"))
            self.styles[v] = [np.array(j[k]["data"], np.float32).reshape(j[k]["dims"]) for k in ("style_ttl", "style_dp")]
        return self.styles[v]

    def __call__(self, text, voice, speed=1.0, steps=6, seed=0):
        t = normalize("NFKD", text.strip())
        t = f"<ko>{t if t[-1] in '.?!' else t + '.'}</ko>"
        ids = np.array([[self.index[ord(ch)] for ch in t]], np.int64)
        mask = np.ones((1, 1, ids.shape[1]), np.float32)
        ttl, dp = self.style(voice)
        dur = self.dp.run(None, dict(text_ids=ids, style_dp=dp, text_mask=mask))[0] / speed
        emb = self.te.run(None, dict(text_ids=ids, style_ttl=ttl, text_mask=mask))[0]
        n = int(np.ceil(dur[0] * self.sr / self.chunk))
        x = np.random.default_rng(seed).standard_normal((1, self.dim, n)).astype(np.float32)
        lm = np.ones((1, 1, n), np.float32)
        for i in range(steps):
            x = self.ve.run(None, dict(noisy_latent=x, text_emb=emb, style_ttl=ttl, text_mask=mask, latent_mask=lm,
                                       current_step=np.array([i], np.float32), total_step=np.array([steps], np.float32)))[0]
        w = self.vo.run(None, dict(latent=x))[0].reshape(-1)[: int(dur[0] * self.sr)]
        return signal.resample_poly(w, 160, self.sr // 100).astype(np.float32)


def noise(n, rnd):
    """버스·거리 소음을 흉내 낸 저주파 위주 잡음 + 엔진 웅웅거림"""
    g = np.random.default_rng(rnd.randrange(1 << 30))
    f = np.fft.rfft(g.standard_normal(n)); k = np.arange(len(f)) + 1
    x = np.fft.irfft(f / k ** rnd.uniform(0.35, 0.8), n)
    t = np.arange(n) / 16000
    x = x / (x.std() + 1e-9) + 0.5 * np.sin(2 * np.pi * rnd.uniform(60, 110) * t + np.sin(2 * np.pi * 0.7 * t))
    return (x / x.std()).astype(np.float32)


def elder(w, rnd):
    """느린 말, 음높이 이동, 목소리 떨림(4~7Hz), 낱말 사이 쉼"""
    r = rnd.uniform(0.9, 1.08)
    w = signal.resample(w, int(len(w) / r))
    t = np.arange(len(w)) / 16000
    w = w * (1 + rnd.uniform(0.1, 0.3) * np.sin(2 * np.pi * rnd.uniform(4, 7) * t))
    jitter = np.cumsum(1 + rnd.uniform(0.004, 0.012) * np.sin(2 * np.pi * rnd.uniform(4, 7) * t)) - 1
    w = np.interp(np.clip(jitter, 0, len(w) - 1), np.arange(len(w)), w)
    b, a = signal.butter(2, rnd.uniform(3000, 5000) / 8000)
    return signal.lfilter(b, a, w).astype(np.float32)


def mix(w, snr, rnd):
    p = np.sqrt((w ** 2).mean()) + 1e-9
    return w + noise(len(w), rnd) * p / 10 ** (snr / 20)


def main(split, part=0, parts=1):
    tts = TTS()
    items = extra_corpus(1500) if split == "extra" else corpus(split, dict(train=24, val=4, test=18)[split])
    out = ROOT / f"ml/audio/{split}"
    out.mkdir(parents=True, exist_ok=True)
    have = {x["file"]: x for f in out.glob("part*.json") for x in json.loads(f.read_text(encoding="utf-8"))}
    rows = []
    for i, r in enumerate(items):
        if i % parts != part:
            continue
        old = have.get(f"{i:05d}.wav")
        if old and old["text"] == r["text"] and (out / old["file"]).exists():  # 문장이 바뀐 것만 다시 만든다
            rows.append(old); continue
        rnd = random.Random(i * 7919 + 3)
        voice = VOICES[split][i % len(VOICES[split])]
        cond = ("clean", "elder_sim", "noisy", "elder_sim_noisy")[(i // len(VOICES[split])) % 4]
        w = tts(number_words(r["text"]), voice, rnd.uniform(0.68, 0.85) if "elder" in cond else rnd.uniform(0.95, 1.1), seed=i)
        if "elder" in cond:
            w = elder(w, rnd)
        pad = lambda: np.zeros(int(16000 * rnd.uniform(0.15, 0.5)), np.float32)
        w = np.concatenate([pad(), w, pad()])
        if "noisy" in cond:
            w = mix(w, rnd.uniform(3, 15), rnd)
        w = np.clip(w / (np.abs(w).max() + 1e-9) * rnd.uniform(0.3, 0.9), -1, 1)
        f = out / f"{i:05d}.wav"
        sf.write(f, w, 16000, subtype="PCM_16")
        rows.append(dict(r, file=f.name, voice=voice, condition=cond, seconds=round(len(w) / 16000, 2)))
    (out / f"part{part}.json").write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    print(split, part, len(rows), round(sum(x["seconds"] for x in rows)), "s")


if __name__ == "__main__":
    main(sys.argv[1], *map(int, sys.argv[2:4]))
