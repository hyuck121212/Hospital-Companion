"""배포용 ONNX를 브라우저와 같은 라이브러리(web/scripts/asr-web.ts)로 채점할 수 있게 평가 음성을 raw float32로 푼다.
eval_asr와 같은 뽑기를 쓰므로 --n이 같으면 문장도 같다. 사용: python -m ml.dump_pcm --n 96,60,30,60,60
"""
import argparse
import json

from .eval_asr import ROOT, load

if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("--n", default="96,60,30,60,60"); a = a.parse_args()
    out = ROOT / "data/cache/pcm"; out.mkdir(parents=True, exist_ok=True)
    rows = []
    for i, x in enumerate(load(*map(int, a.n.split(",")))):
        p = out / f"{i:04}.f32"; x.pop("audio").astype("<f4").tofile(p)
        rows.append(dict(x, pcm=str(p)))
    (out / "list.json").write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    print(len(rows), out / "list.json")
