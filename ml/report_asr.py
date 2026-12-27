"""음성 모델 비교표. 사용: python -m ml.report_asr
1) 전체 시험(asr_final_*)에서 비교용 묶음(asr_screen_*)과 같은 음성만 골라 같은 조건의 표를 만든다.
2) 글자 오류율의 95% 구간은 음성 단위로 다시 뽑아(bootstrap) 구한다. 원본 Whisper-base와의 차이는 같은 음성끼리 짝지어 구한다.
결과: data/eval/asr_report.json, docs/ASR_RESULTS.md
"""
import json
import pathlib

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
EV = ROOT / "data/eval"
SETS = [("domain", "병원·길찾기(합성)"), ("heami", "같은 명령, 다른 합성기"), ("cv", "실제: Common Voice"), ("fleurs", "실제: FLEURS"), ("zeroth", "실제: Zeroth")]
NAMES = {"final": "**최종 모델**", "web-q8": "**최종 모델, 앱에 넣은 q8**", "whisper-tiny": "whisper-tiny", "whisper-base": "whisper-base(원본)", "whisper-small": "whisper-small", "base-dec": "디코더만 학습", "base-full": "전체 학습", "base-komixv2": "komixv2 base*", "small-komixv2": "komixv2 small*", "small-sungbeom": "SungBeom small", "small-elder70": "elder70 small"}


def key(r):
    return r["set"], r.get("file") or r["ref"]


def load(tag):
    return {(j := json.loads(p.read_text(encoding="utf-8")))["model"]: j for p in sorted(EV.glob(f"asr_{tag}_*.json"))}


def boot(rows, base=None, n=4000):
    """(오류율, 하한, 상한, 원본과의 차이 하한, 상한) 단위 %"""
    e, l = np.array([r["errs"] for r in rows], float).T
    pick = np.random.default_rng(1).integers(0, len(e), (n, len(e)))
    x = e[pick].sum(1) / l[pick].sum(1)
    out = [e.sum() / l.sum(), *np.quantile(x, [.025, .975])]
    if base is not None:
        b = np.array([base[key(r)]["errs"][0] for r in rows], float)
        out += [*np.quantile(x - b[pick].sum(1) / l[pick].sum(1), [.025, .975])]
    return [round(100 * float(v), 1) for v in out]


def table(models):
    base = {key(r): r for r in models["whisper-base"]["rows"]}
    res = {}
    for m, j in models.items():
        assert {key(r) for r in j["rows"]} == set(base), f"{m}: 시험 음성이 다름"
        res[m] = {s: dict(zip(("cer", "lo", "hi", "diff_lo", "diff_hi"), boot([r for r in j["rows"] if r["set"] == s], base))) for s, _ in SETS}
    return res


def md(res, n):
    rows = ["| 모델 | " + " | ".join(f"{t} ({n[s]}개)" for s, t in SETS) + " |", "|---|" + "---|" * len(SETS)]
    for m in sorted(res, key=lambda m: (list(NAMES).index(m) if m in NAMES else 99)):
        rows.append(f"| {NAMES.get(m, m)} | " + " | ".join(f"{(c := res[m][s])['cer']} ({c['lo']}–{c['hi']})" for s, _ in SETS) + " |")
    return "\n".join(rows)


def main():
    full, screen = load("final"), load("screen")
    out, text = {}, ["# 음성인식 비교 결과", "", "`python -m ml.report_asr`가 만든 문서입니다. 숫자는 글자 오류율(%)이고 낮을수록 좋습니다. 괄호는 95% 구간입니다.", ""]
    out["full"] = table(full); n = {s: sum(r["set"] == s for r in full["whisper-base"]["rows"]) for s, _ in SETS}
    text += [f"## 전체 시험 ({sum(n.values()):,}개)", "", md(out["full"], n), ""]
    if screen:
        want = {key(r) for r in next(iter(screen.values()))["rows"]}
        for m, j in full.items():
            screen.setdefault(m, dict(j, rows=[r for r in j["rows"] if key(r) in want]))
        out["screen"] = table(screen); n = {s: sum(k[0] == s for k in want) for s, _ in SETS}
        text += [f"## 모든 후보를 같은 묶음으로 ({len(want)}개)", "", md(out["screen"], n), ""]
    text += ["\\* 이용 조건이 적혀 있지 않아 비교만 하고 배포하지 않는 모델.", "", "실제 고령 화자의 음성은 구하지 못해 고령층 정확도는 확인하지 못했습니다."]
    (EV / "asr_report.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    (ROOT / "docs/ASR_RESULTS.md").write_text("\n".join(text) + "\n", encoding="utf-8")
    print("\n".join(text))
    for m, r in out["full"].items():
        print(m, {s: (r[s]["diff_lo"], r[s]["diff_hi"]) for s, _ in SETS})


if __name__ == "__main__":
    main()
