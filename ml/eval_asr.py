"""ASR 비교. 세트: domain(합성 병원 명령, 학습에 없는 화자·문형·병원명), heami(학습과 다른 합성기로 읽은 같은 명령),
cv(실제 일반 화자 Common Voice), fleurs(실제 낭독), zeroth(실제 낭독). 실제 고령 화자 세트는 구하지 못해 없다.
사용: python -m ml.eval_asr --n 96,60,30[,zeroth,heami] --out screen 모델 [모델+prompt ...]
결과: data/eval/asr_{out}_{모델}.json (문장별 전사 포함)
"""
import argparse
import csv
import io
import json
import pathlib
import random
import re
import sys
import tarfile
import time

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
SP = ROOT / "data/raw/speech"
PROMPT = "대구 병원 안내. 경북대병원, 칠곡경북대병원, 계명대 동산병원, 영남대병원, 대구가톨릭대병원, 파티마병원, 대구의료원, 보훈병원. 623번, 급행5번, 724-1번 버스."


def norm(s):
    return re.sub(r"[^가-힣a-z0-9]", "", s.lower())


def cer(ref, hyp):
    r, h = norm(ref), norm(hyp)
    d = np.arange(len(h) + 1)
    for i, a in enumerate(r, 1):
        p, d[0] = d[0], i
        for j, b in enumerate(h, 1):
            p, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, p + (a != b))
    return int(d[-1]), len(r)


def decode_audio(src):
    """16kHz 모노 float32"""
    import av
    with av.open(src) as c:
        rs = av.AudioResampler(format="s16", layout="mono", rate=16000)
        parts = [f.to_ndarray().reshape(-1) for frame in c.decode(audio=0) for f in rs.resample(frame)]
        parts += [f.to_ndarray().reshape(-1) for f in rs.resample(None)]
    return np.concatenate(parts).astype(np.float32) / 32768


def hear(model, audio, prompt=None, limit=128):
    """한 번 받아쓴다. faster-whisper는 30초에 모자란 특징을 0으로 채우는데, 원래 Whisper와 브라우저 라이브러리는 '소리'를 무음으로 채운다.
    그대로 두면 짧은 말에서 원모델의 오류가 크게 부풀려지므로 소리를 먼저 30초로 채워 앱과 같은 조건으로 잰다."""
    seg, _ = model.transcribe(np.pad(audio, (0, max(0, 480000 - len(audio)))), language="ko", beam_size=1, without_timestamps=True, condition_on_previous_text=False,
                              temperature=0.0, max_new_tokens=limit, initial_prompt=prompt)
    return "".join(s.text for s in seg).strip()


def load(n_domain, n_cv, n_fleurs, n_zeroth=0, n_heami=0, split="test"):
    out = []
    rows = sorted((r for f in (ROOT / f"ml/audio/{split}").glob("part*.json") for r in json.loads(f.read_text(encoding="utf-8"))), key=lambda r: r["file"])
    random.Random(1).shuffle(rows)
    for r in rows[:n_domain]:
        out.append(dict(r, set="domain", ref=r["text"], audio=decode_audio(str(ROOT / f"ml/audio/{split}" / r["file"]))))
    rows = list(csv.DictReader(open(SP / "cv_ko_test.tsv", encoding="utf-8", newline=""), delimiter="\t", quoting=csv.QUOTE_NONE))
    random.Random(1).shuffle(rows)
    pick = {r["path"]: r for r in rows[:n_cv]}
    if pick:
        with tarfile.open(SP / "cv_ko_test.tar") as t:
            for m in t:
                k = pathlib.PurePosixPath(m.name).name
                if k in pick:
                    out.append(dict(set="cv", ref=pick[k]["sentence"], age=pick[k]["age"], file=k, audio=decode_audio(io.BytesIO(t.extractfile(m).read()))))
    if n_fleurs:
        rows = [x.rstrip("\n").split("\t") for x in open(SP / "fleurs_ko_test.tsv", encoding="utf-8")]
        random.Random(1).shuffle(rows)
        pick = {r[1]: r[2] for r in rows[:n_fleurs]}
        with tarfile.open(SP / "fleurs_ko_test.tar.gz") as t:
            for m in t:
                k = pathlib.PurePosixPath(m.name).name
                if k in pick:
                    out.append(dict(set="fleurs", ref=pick.pop(k), file=k, audio=decode_audio(io.BytesIO(t.extractfile(m).read()))))
                    if not pick:
                        break
    if n_zeroth:
        import pyarrow.parquet as pq
        t = pq.read_table(SP / "zeroth_test.parquet", columns=["audio", "text"]).to_pylist()
        for i in sorted(random.Random(1).sample(range(len(t)), min(n_zeroth, len(t)))):
            out.append(dict(set="zeroth", ref=t[i]["text"], file=f"zeroth-{i}", audio=decode_audio(io.BytesIO(t[i]["audio"]["bytes"]))))
    if n_heami:
        d = ROOT / "ml/audio/heami"
        for r in json.loads((d / "index.json").read_text(encoding="utf-8"))[:n_heami]:
            out.append(dict(r, set="heami", ref=r["text"], audio=decode_audio(str(d / r["file"]))))
    return out


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    a = argparse.ArgumentParser()
    a.add_argument("--n", default="96,60,30"); a.add_argument("--out", default="screen"); a.add_argument("--threads", type=int, default=6); a.add_argument("models", nargs="+")
    a = a.parse_args()
    from faster_whisper import WhisperModel
    data = load(*map(int, a.n.split(",")))
    for name in a.models:
        base, _, opt = name.partition("+")
        path = ROOT / "data/cache/models/ct2" / base  # 직접 학습한 모델은 ml.export_asr가 여기에 넣는다
        m = WhisperModel(str(path), device="cpu", compute_type="int8", cpu_threads=a.threads)
        rows = []
        for x in data:
            t = time.perf_counter()
            hyp = hear(m, x["audio"], PROMPT if opt == "prompt" else None)
            rows.append(dict({k: v for k, v in x.items() if k != "audio"}, hyp=hyp, s=round(time.perf_counter() - t, 3), errs=cer(x["ref"], hyp)))
        summary = {}
        for s in sorted({r["set"] for r in rows}) + sorted({r["condition"] for r in rows if "condition" in r}):
            rs = [r for r in rows if r["set"] == s or r.get("condition") == s]
            summary[s] = dict(n=len(rs), cer=round(sum(r["errs"][0] for r in rs) / sum(r["errs"][1] for r in rs), 4), exact=round(sum(r["errs"][0] == 0 for r in rs) / len(rs), 3))
        lat = sorted(r["s"] for r in rows)
        summary["latency_s"] = dict(p50=lat[len(lat) // 2], p95=lat[int(len(lat) * .95)])
        (ROOT / "data/eval").mkdir(exist_ok=True)
        (ROOT / f"data/eval/asr_{a.out}_{name.replace('+', '_')}.json").write_text(json.dumps(dict(model=name, size_mb=round((path / "model.bin").stat().st_size / 1e6), summary=summary, rows=rows), ensure_ascii=False, indent=0), encoding="utf-8")
        print(name, json.dumps(summary, ensure_ascii=False), flush=True)
        del m


if __name__ == "__main__":
    main()
