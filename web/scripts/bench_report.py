"""bench.ts 조각을 합쳐 요약(data/eval/routing_benchmark.json)을 만든다."""
import collections
import glob
import json
import os
import pathlib
import statistics as st
import sys

sys.stdout.reconfigure(encoding="utf-8")
D = pathlib.Path(__file__).resolve().parents[2] / "data/eval"
R = sorted((r for f in glob.glob(str(D / "bench_*.json")) for r in json.load(open(f, encoding="utf-8"))), key=lambda r: r["q"])


def pct(v, p):
    v = sorted(v)
    return round(v[min(len(v) - 1, int(len(v) * p))], 1) if v else None


ok = [r for r in R if r["status"] == "ok"]
out = dict(queries=len(R), status=collections.Counter(r["status"] for r in R), plan_ms=dict(p50=pct([r["ms"] for r in R], .5), p95=pct([r["ms"] for r in R], .95)))
C = [r for r in R if r["dijkstra"]]
out["optimality_mismatch"] = [r["q"] for r in C if len({r[a]["arr"] for a in ("dijkstra", "astar", "raptor")}) > 1]
out["fastest_gap_s_max"] = max((r["fast"]["min"] * 60 - (r["dijkstra"]["arr"] - r["start"]) for r in ok if r["dijkstra"]["arr"]), default=None)
out["algorithms"] = {a: dict(ms_p50=pct([r[a]["ms"] for r in C], .5), ms_p95=pct([r[a]["ms"] for r in C], .95), settled_mean=round(st.mean(r[a]["n"] for r in C))) for a in ("dijkstra", "astar", "raptor")}
out["options"] = {k: dict(minutes=round(st.mean(r[k]["min"] for r in ok), 1), walk_m=round(st.mean(r[k]["walk"] for r in ok)), longest_walk_m=round(st.mean(r[k]["longest"] for r in ok)), transfers=round(st.mean(r[k]["transfers"] for r in ok), 2)) for k in ("walk", "fast", "few")}
V = []
for r in ok:
    if r["walk"]["min"] > r["fast"]["min"] + 31: V.append((r["q"], "추가시간 초과"))
    if r["walk"]["walk"] > min(r["fast"]["walk"], r["few"]["walk"]) + 31: V.append((r["q"], "최소 도보 아님"))
    if r["few"]["transfers"] > min(r["fast"]["transfers"], r["walk"]["transfers"]): V.append((r["q"], "최소 환승 아님"))
    for k in ("walk", "fast", "few", "slow"):
        if r[k] and (not r[k]["stepFree"] or r[k]["stairs"]): V.append((r["q"], k + " 계단 회피 위반"))
        if r[k] and (r[k]["walk"] > 1500 or r[k]["longest"] > 1000): V.append((r["q"], k + " 도보 한도 위반"))
out["violations"] = V
(D / "routing_benchmark.json").write_text(json.dumps(dict(out, rows=R), ensure_ascii=False, indent=1), encoding="utf-8")
for f in glob.glob(str(D / "bench_*.json")):
    os.remove(f)
print(json.dumps(out, ensure_ascii=False, indent=1))
