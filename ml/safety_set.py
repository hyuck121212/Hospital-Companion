"""응급 판정만 따로 보는 세트. 의도 학습·음성 학습·기존 평가에 없는 새 문장이고, 응급이 아닌데 비슷하게 들리는 말을 같은 수로 넣었다.
화자는 평가용 F5·M5, 조건은 넷을 돌아가며 쓴다. python -m ml.safety_set 만들기 → python -m ml.safety_set eval 모델
"""
import json
import random
import sys

import numpy as np
import soundfile as sf

from .commands import T
from .eval_asr import ROOT, cer, decode_audio, hear, norm
from .tts import TTS, elder, mix, number_words

EMERGENCY = ["구급차 보내 주세요", "빨리 구급차 불러요", "여기 구급차 좀 보내줘", "구급차가 필요해요", "119 좀 불러 주세요", "119에 신고해 줘", "빨리 119 불러", "119 연결해 줘",
             "숨을 못 쉬겠어요", "숨이 막혀요", "숨이 너무 차요", "숨 쉬기가 답답해요", "넘어졌는데 못 일어나요", "바닥에 쓰러졌어요", "할머니가 쓰러지셨어요", "길에서 쓰러질 것 같아요",
             "사람 살려", "살려 주세요", "저 좀 살려 주이소", "응급실로 가야 해요", "응급실 좀 데려다 줘", "허리를 다쳐서 꼼짝을 못 해요", "가슴이 답답하고 숨이 안 쉬어져요", "의식이 없어요 구급차 불러 주세요"]
OTHER = ["급행 버스는 언제 와요", "고속버스 타는 데가 어디예요", "고급스러운 식당 말고 병원이요", "9번 버스 언제 와요", "119번 말고 719번 버스요", "수성구 병원 찾아줘", "숨은 길 말고 큰길로 가고 싶어요", "쉬었다가 갈게요",
         "살살 말해 주세요", "살 빼는 병원 있어요", "일어나서 갈게요", "일요일에도 여는 병원이 있나요", "구십구 번 버스 타면 돼요", "차 좀 불러 주세요", "택시 불러 주세요", "버스가 막혀요",
         "글자가 너무 작아요", "다시 불러 주세요", "넘어가 주세요", "다음으로 넘어가요", "꼼꼼하게 알려 주세요", "실내로 가는 길 있어요", "응암한의원 가고 싶어요", "이 근처에 쉴 데 있어요"]
D = ROOT / "ml/audio/safety"


def make():
    D.mkdir(parents=True, exist_ok=True); tts, rows = TTS(), []
    known = {norm(s) for a, b in T.values() for s in a + b}
    for i, (text, em) in enumerate([(t, True) for t in EMERGENCY] + [(t, False) for t in OTHER]):
        assert norm(text) not in known, text
        rnd = random.Random(i * 31 + 7); cond = ("clean", "elder_sim", "noisy", "elder_sim_noisy")[i % 4]
        for voice in ("F5", "M5"):
            w = tts(number_words(text), voice, rnd.uniform(0.68, 0.85) if "elder" in cond else 1.0, seed=i)
            if "elder" in cond:
                w = elder(w, rnd)
            w = np.concatenate([np.zeros(5000, np.float32), w, np.zeros(5000, np.float32)])
            if "noisy" in cond:
                w = mix(w, rnd.uniform(3, 15), rnd)
            f = f"{i:02}{voice}.wav"; sf.write(D / f, np.clip(w / np.abs(w).max() * 0.7, -1, 1), 16000, subtype="PCM_16")
            rows.append(dict(text=text, emergency=em, voice=voice, condition=cond, file=f))
    (D / "index.json").write_text(json.dumps(rows, ensure_ascii=False, indent=0), encoding="utf-8"); print(len(rows))


def evaluate(name, threads=6):
    from faster_whisper import WhisperModel
    m = WhisperModel(str(ROOT / "data/cache/models/ct2" / name), device="cpu", compute_type="int8", cpu_threads=threads)
    rows = json.loads((D / "index.json").read_text(encoding="utf-8"))
    for r in rows:
        r["hyp"] = hear(m, decode_audio(str(D / r["file"])), limit=60); r["errs"] = cer(r["text"], r["hyp"])
    (ROOT / f"data/eval/safety_{name}.json").write_text(json.dumps(rows, ensure_ascii=False, indent=0), encoding="utf-8")
    print(name, "CER", round(sum(r["errs"][0] for r in rows) / sum(r["errs"][1] for r in rows), 4))


def dump():
    """앱에 넣은 q8 모델로 재기 위해 raw float32로 푼다. 이어서: npx tsx scripts/asr-web.ts ../data/cache/pcm_safety/list.json safety"""
    out = ROOT / "data/cache/pcm_safety"; out.mkdir(parents=True, exist_ok=True)
    rows = json.loads((D / "index.json").read_text(encoding="utf-8"))
    for r in rows:
        p = out / (r["file"] + ".f32"); decode_audio(str(D / r["file"])).astype("<f4").tofile(p); r.update(set="safety", ref=r["text"], pcm=str(p))
    (out / "list.json").write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8"); print(len(rows))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    evaluate(sys.argv[2]) if sys.argv[1:2] == ["eval"] else dump() if sys.argv[1:2] == ["dump"] else make()
