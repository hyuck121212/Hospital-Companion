"""병원 이름이 없는 짧은 말(응급, 안내 중 대답, 버스 번호, 일상). 병원 문장에만 치우치면 모델이 '말이 너무 빨라요'에서도 병원 이름을 지어낸다.
학습 화자(F1-3 M1-3)로 읽는다. 평가(test·heami·safety)와 검증(val·dev) 문장이 하나라도 섞이면 멈춘다. python -m ml.daily [조각 조각수]
"""
import json
import random
import sys

import numpy as np
import soundfile as sf

from .commands import BUSES, DEPTS, T
from .eval_asr import ROOT, norm
from .tts import TTS, VOICES, elder, mix, number_words

EMERGENCY = """구급차요 구급차|구급차 불러|구급차 한 대만 보내 주세요|구급차를 불러야 해요|얼른 구급차 불러 주이소|아이고 구급차|구급차 전화번호가 뭐예요|구급차 와 달라고 해 줘
119|119요|119 전화|119로 전화해|119 눌러 줘|119에 연락 좀 해 줘요|119 구급대 불러 줘|119에 빨리 연락해 주이소|119가 필요해|119 부탁해요
숨이 차요|숨이 차서 못 걷겠어|숨이 가빠요|숨이 안 쉬어져요|숨을 못 쉬겠어|숨 쉬는 게 힘들어|숨이 콱 막혀|숨쉬기 어려워요
쓰러졌어요|아저씨가 쓰러졌어요|여기 사람이 쓰러져 있어요|남편이 쓰러졌어|어지러워서 쓰러지겠어|넘어져서 다쳤어요|넘어졌어요 도와주세요|미끄러져서 못 일어나요|다리가 부러진 것 같아|일어날 수가 없어요|꼼짝을 못 하겠어요|몸이 안 움직여요
살려주이소|제발 살려 줘|살려 주세요 여기요|사람 좀 살려 주세요|응급실|응급실에 가야겠어|응급실이요 응급실|응급실로 빨리 가자|가슴이 아파요|가슴이 조여요|피가 많이 나요|피가 안 멈춰요|머리를 다쳤어요|정신이 없어요 도와주세요|말이 어눌해졌어요|한쪽 팔에 힘이 없어요""".replace("\n", "|").split("|")
DAILY = """말이 빨라요|말이 너무 빠릅니다|천천히 말씀해 주세요|조금 느리게 해 줘|크게 말해 줘|목소리가 너무 작아요|잘 못 들었습니다|다시 한 번 들려주세요|처음부터 다시 말해 줘|그만 말해|조용히 해 줘|이제 됐어요
버스 왔어요|버스 탔어요|지금 버스에 탔습니다|막 탔어요|아직 기다리고 있어요|버스를 놓쳤어요|버스가 그냥 지나갔어|지금 내렸어요|내렸습니다|도착했어요|다 왔어요|병원 앞에 왔어요|어디서 내려야 돼요|몇 정거장 남았어요|다음에 내리면 돼요|지하철 탔어요|지하철에서 내렸어|환승은 어디서 해요|엘리베이터가 어디 있어요|엘리베이터가 고장 났어요|계단은 못 올라가요|계단 말고 다른 길 있어요
길을 잃어버렸어|여기가 어딘지 모르겠어|반대쪽으로 온 것 같아요|버스를 잘못 탔나 봐요|어느 쪽으로 가야 돼요|이 길이 맞아요|횡단보도 건넜어요|얼마나 더 걸어야 돼요|다리가 아파서 쉬었다 갈래|조금만 걷고 싶어요|덜 걷는 길로 가 줘|빨리 가는 길 알려 줘
네|네 맞습니다|네 그렇게 해 주세요|응 그거야|맞아 거기야|그래요 그걸로 해 줘|아니에요|아니 거기 말고|아닙니다|그거 아니야|첫 번째 거|두 번째 병원이요|세 번째|위에 있는 거|취소해 줘|뒤로 가 줘|처음 화면으로
집에 갈래|집으로 갈 거야|집에 가는 길 알려 줘|이제 집에 가자|우리 아들한테 전화해 줘|딸한테 문자 보내 줘|글자 좀 크게 해 줘|화면이 안 보여요|이거 어떻게 하는 거예요|뭐부터 해야 돼요|도와주세요|좀 도와줘요|약국은 어디 있어요|오늘 날씨가 추워요|점심 먹고 갈게요|내일 아침 아홉 시에 갈 거야|다음 주 월요일이요|오후 두 시 반이요|진료 끝났어요|약 받았어요|반월당역|동대구역이요|대구역에서 출발해요|서문시장에서 갈 거예요|칠성시장|두류역에서요|시청 앞이요|범어네거리""".replace("\n", "|").split("|")
SLOT = ["{b}번 버스", "{b}번", "{b}번 버스 타면 돼요", "{b}번 어디까지 왔어요", "{b}번 버스 탔어요", "{b}번 곧 와요", "{d} 가고 싶어", "{d} 찾아 줘", "가까운 {d} 알려 주세요", "{d} 잘하는 데 어디야", "근처에 {d} 있어요", "{b}번 놓쳤어요"]
D = ROOT / "ml/audio/daily"


def sentences(seed=53):
    rnd = random.Random(seed); out = [(s, "emergency") for s in EMERGENCY for _ in range(4)] + [(s, "daily") for s in DAILY for _ in range(3)]
    for t in SLOT:
        out += [(t.replace("{b}", b).replace("{d}", d), "daily") for b, d in zip(rnd.sample(BUSES, 14), rnd.choices(DEPTS, k=14))]
    from .commands import corpus
    from .safety_set import EMERGENCY as SE, OTHER as SO
    from .soup import PHRASES
    held = {norm(r["text"]) for r in corpus("test", 18) + corpus("val", 4) if not r["hospital"]} | {norm(s) for s in SE + SO + PHRASES} | {norm(s) for _, b in T.values() for s in b}
    drop = sorted({s for s, _ in out if norm(s) in held})
    return [x for x in out if x[0] not in drop], drop


def main(part=0, parts=1):
    items, drop = sentences(); print("평가·검증과 같아 뺀 문장", drop)
    D.mkdir(parents=True, exist_ok=True); tts, rows, V = TTS(), [], VOICES["train"]
    for i, (text, kind) in enumerate(items):
        if i % parts != part:
            continue
        rnd = random.Random(i * 6007 + 5); voice = V[i % len(V)]; cond = ("clean", "elder_sim", "noisy", "elder_sim_noisy")[rnd.randrange(4)]
        w = tts(number_words(text), voice, rnd.uniform(0.68, 0.85) if "elder" in cond else rnd.uniform(0.92, 1.1), seed=i)
        if "elder" in cond:
            w = elder(w, rnd)
        w = np.concatenate([np.zeros(int(16000 * rnd.uniform(0.15, 0.6)), np.float32), w, np.zeros(int(16000 * rnd.uniform(0.15, 0.6)), np.float32)])
        if "noisy" in cond:
            w = mix(w, rnd.uniform(3, 15), rnd)
        f = f"{i:05d}.wav"; sf.write(D / f, np.clip(w / (np.abs(w).max() + 1e-9) * rnd.uniform(0.3, 0.9), -1, 1), 16000, subtype="PCM_16")
        rows.append(dict(text=text, intent=kind, hospital=None, file=f, voice=voice, condition=cond, seconds=round(len(w) / 16000, 2)))
    (D / f"part{part}.json").write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8"); print(len(rows))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8"); main(*map(int, sys.argv[1:3]))
