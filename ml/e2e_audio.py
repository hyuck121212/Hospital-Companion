"""화면 시험에 쓸 말소리를 만든다(평가 화자 F5·M5, 일부는 느린 말·소음). python -m ml.e2e_audio"""
import json
import pathlib
import random

import numpy as np
import soundfile as sf

from .tts import TTS, elder, mix, number_words

OUT = pathlib.Path(__file__).resolve().parents[1] / "web/e2e/audio"
LINES = {"go": ("경북대병원 가고 싶어", "M5", "clean"), "yes": ("네 맞아요", "M5", "clean"), "from": ("반월당역", "M5", "clean"), "boarded": ("버스 탔어요", "M5", "noisy"),
         "again": ("다시 말해 줘", "M5", "clean"), "emergency": ("구급차 불러줘", "F5", "elder"), "call": ("영남대병원에 전화하고 싶어", "F5", "elder")}

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    tts = TTS()
    for k, (text, voice, cond) in LINES.items():
        rnd = random.Random(k)
        w = tts(number_words(text), voice, 0.8 if cond == "elder" else 1.0, seed=1)
        if cond == "elder":
            w = elder(w, rnd)
        if cond == "noisy":
            w = mix(w, 12, rnd)
        w = w / np.abs(w).max() * 0.6
        sf.write(OUT / f"{k}.wav", w, 16000, subtype="PCM_16")
    (OUT / "index.json").write_text(json.dumps({k: v[0] for k, v in LINES.items()}, ensure_ascii=False, indent=1), encoding="utf-8")
