"""의도 분류기 비교·학습. 문형 단위로 나눈 평가 세트에서 고르고, 선택 모델을 브라우저용 JSON으로 내보낸다."""
import json
import pathlib
import re
import sys

import joblib
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score
from sklearn.model_selection import StratifiedKFold, cross_val_score
from sklearn.naive_bayes import MultinomialNB
from sklearn.pipeline import make_pipeline
from sklearn.svm import LinearSVC

from .commands import T, corpus

ROOT = pathlib.Path(__file__).resolve().parents[1]
RULES = [("emergency", "살려|구급차|119|일일구|응급|쓰러|숨이|숨쉬|못일어"), ("call_hospital", "전화|번호"), ("book_hospital", "예약|적어"), ("hospital_hours", "몇시|시간|문닫|문열|요일에"),
         ("go_home", "집에|집으로|귀가"), ("bus_when", "언제와|언제오|몇분"), ("where_alight", "내려|내리|정거장|정류장"), ("repeat", "다시|한번더|뭐라"), ("slower", "천천히|빨라|느리게"),
         ("stop_speech", "그만|꺼|멈춰|조용"), ("boarded", "탔"), ("arrived", "내렸|도착|다왔"), ("lost", "길을|어디야|잘못"), ("favorites", "자주|저장|늘가던"), ("find_department", "근처|가까운"), ("go_hospital", "○|병원|의원"),
         ("help", "도와|사용|도움"), ("no", "아니|틀렸|말고"), ("yes", "네|응|맞|그래|좋아")]


def norm(text, hospital=None):
    if hospital:
        text = text.replace(hospital, "○")
    return "^" + re.sub(r"[\s.,?!~'\"·]", "", text.lower()) + "$"


def rule(x):
    return next((k for k, p in RULES if re.search(p, x)), "go_hospital")


def guard(x):
    """분류기보다 먼저 보는 규칙. 응급 표현은 다른 어떤 의도보다 우선한다."""
    if re.search(r"119|일일구|구급차|살려|응급실|쓰러|숨이|숨쉬|숨을|못일어나|꼼짝을못", x):
        return "emergency"
    if "○" not in x and re.search("내과|외과|안과|치과|한의원|피부과|신경과|의학과|산부인과", x) and not re.search("전화|예약", x):
        return "find_department"
    return None


def data(split, n):
    c = corpus(split, n)
    return [norm(r["text"], r["hospital_text"]) for r in c], [r["intent"] for r in c]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    Xtr, ytr = data("train", 6); Xte, yte = data("test", 4)
    # 병원명을 가린 뒤에는 같은 문장이 반복되므로 문장 단위로 중복을 없앤다
    tr, te = sorted(set(zip(Xtr, ytr))), sorted(set(zip(Xte, yte)))
    te = [t for t in te if t not in set(tr)]
    Xtr, ytr, Xte, yte = [a for a, _ in tr], [b for _, b in tr], [a for a, _ in te], [b for _, b in te]
    res = {"rules": dict(accuracy=accuracy_score(yte, [rule(x) for x in Xte]), macro_f1=f1_score(yte, [rule(x) for x in Xte], average="macro"))}
    models = lambda: dict(nb=MultinomialNB(alpha=0.1), logreg=LogisticRegression(C=30, max_iter=2000, class_weight="balanced"), svm=LinearSVC(C=1, class_weight="balanced"))
    best = None
    for hi in (2, 3, 4):
        for name in models():
            pipe = make_pipeline(TfidfVectorizer(analyzer="char", ngram_range=(1, hi), sublinear_tf=True, lowercase=False), models()[name])
            cv = cross_val_score(pipe, Xtr, ytr, cv=StratifiedKFold(5, shuffle=True, random_state=0), scoring="f1_macro").mean()
            pipe.fit(Xtr, ytr); q = pipe.predict(Xte)
            res[f"{name}_1-{hi}"] = dict(train_cv_macro_f1=cv, accuracy=accuracy_score(yte, q), macro_f1=f1_score(yte, q, average="macro"))
            if name != "nb" and (best is None or cv > best[0]):  # 선택은 학습 세트 교차검증만 본다
                best = (cv, f"{name}_1-{hi}", hi, pipe)
    _, chosen, hi, pipe = best
    v, m = pipe[0], pipe[1]
    p = [guard(x) or y for x, y in zip(Xte, pipe.predict(Xte))]
    res["hybrid(선택 모델+응급·진료과 규칙)"] = dict(accuracy=accuracy_score(yte, p), macro_f1=f1_score(yte, p, average="macro"))
    danger = dict(emergency_recall=float(np.mean([q == "emergency" for q, g in zip(p, yte) if g == "emergency"])), false_call_rate=float(np.mean([q == "call_hospital" for q, g in zip(p, yte) if g != "call_hospital"])))
    errors = [dict(text=x, gold=g, pred=q) for x, g, q in zip(Xte, yte, p) if g != q]
    k, n = sum(g == q for g, q in zip(yte, p)), len(yte)
    z = 1.96; c = (k / n + z * z / 2 / n) / (1 + z * z / n); w = z * np.sqrt(k / n * (1 - k / n) / n + z * z / 4 / n / n) / (1 + z * z / n)
    out = dict(train_sentences=len(Xtr), test_sentences=n, split="문형 분리(template holdout), 병원명 가림, 선택은 학습 세트 5겹 교차검증", results={k: {a: round(float(b), 4) for a, b in r.items()} for k, r in res.items()}, selected=chosen, final_accuracy_ci95=[round(float(c - w), 3), round(float(c + w), 3)], safety=danger, errors=errors)
    (ROOT / "data/eval/intent.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    joblib.dump(pipe, ROOT / "ml/models/intent.joblib")
    vocab = sorted(v.vocabulary_, key=v.vocabulary_.get)
    (ROOT / "web/src/nlu/intent-model.json").write_text(json.dumps(dict(ngram=[1, hi], classes=list(m.classes_), vocab=vocab, idf=[round(float(x), 4) for x in v.idf_],
        coef=[[round(float(x), 3) for x in row] for row in m.coef_], intercept=[round(float(x), 4) for x in m.intercept_]), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps(dict(out, errors=errors[:25]), ensure_ascii=False, indent=0))


if __name__ == "__main__":
    main()
