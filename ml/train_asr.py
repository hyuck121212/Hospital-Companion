"""whisper-base를 병원 이동 명령과 실제 한국어 음성으로 미세조정한다(CPU).

학습: 합성 명령(화자 F1-3 M1-3) + Common Voice ko train + Zeroth-Korean train 일부. 모두 재배포가 허용된 자료다.
선택: 합성 검증(화자 F4 M4)과 실제 음성 검증(Common Voice 1명 + Zeroth 5명, 학습과 화자·문장이 겹치지 않음)의 평균 CER.
평가 세트(test)의 음성은 읽지 않는다. 평가 문장을 학습에서 빼기 위해 글자만 읽는다.
사용: python -m ml.train_asr --name base-full --freeze none --epochs 5
"""
import argparse
import csv
import io
import json
import math
import pathlib
import random
import sys
import tarfile
import time
from collections import Counter

import numpy as np
import torch
from scipy import signal
from transformers import WhisperForConditionalGeneration, WhisperProcessor

from .eval_asr import SP, cer, decode_audio, norm
from .tts import elder, mix

ROOT = pathlib.Path(__file__).resolve().parents[1]


def synthetic(split):
    d = ROOT / f"ml/audio/{split}"
    rows = [r for f in sorted(d.glob("part*.json")) for r in json.loads(f.read_text(encoding="utf-8"))]
    return [dict(text=r["text"], audio=decode_audio(str(d / r["file"])), real=False) for r in rows]


def common_voice():
    """Common Voice ko train은 화자가 3명뿐이다. 가장 적게 말한 한 명을 통째로 검증에 쓴다."""
    rows = list(csv.DictReader(open(SP / "cv_ko_train.tsv", encoding="utf-8", newline=""), delimiter="\t", quoting=csv.QUOTE_NONE))
    held = Counter(r["client_id"] for r in rows).most_common()[-1][0]
    test = {norm(r["sentence"]) for r in csv.DictReader(open(SP / "cv_ko_test.tsv", encoding="utf-8", newline=""), delimiter="\t", quoting=csv.QUOTE_NONE)}
    pick = {r["path"]: r for r in rows if norm(r["sentence"]) not in test}
    tr, va = [], []
    with tarfile.open(SP / "cv_ko_train.tar") as t:
        for m in t:
            r = pick.get(pathlib.PurePosixPath(m.name).name)
            if r:
                (va if r["client_id"] == held else tr).append(dict(text=r["sentence"], speaker="cv-" + r["client_id"][:8], audio=decode_audio(io.BytesIO(t.extractfile(m).read())), real=True))
    return tr, va


def zeroth(n, val_speakers=5, val_each=12):
    """Zeroth 배포본은 학습·평가에 같은 문장이 많다. 평가에 나오는 문장은 학습·검증에서 모두 빼고, 검증 화자의 문장도 학습에서 뺀다."""
    import pyarrow.parquet as pq
    test = {norm(t) for t in pq.read_table(SP / "zeroth_test.parquet", columns=["text"])["text"].to_pylist()}
    p = pq.ParquetFile(SP / "zeroth_train0.parquet")
    meta = p.read(columns=["speaker_id", "text"]).to_pylist()
    held = [w for w, _ in sorted(Counter(r["speaker_id"] for r in meta).items(), key=lambda x: (x[1], x[0]))[:val_speakers]]
    rnd = random.Random(5); va = set()
    for w in held:
        c = [i for i, r in enumerate(meta) if r["speaker_id"] == w and norm(r["text"]) not in test]
        va |= set(rnd.sample(c, min(val_each, len(c))))
    used = test | {norm(meta[i]["text"]) for i in va}
    c = [i for i, r in enumerate(meta) if r["speaker_id"] not in held and norm(r["text"]) not in used]
    tr = set(rnd.sample(c, min(n, len(c)))); out, i = ([], []), 0
    for b in p.iter_batches(batch_size=64, columns=["audio"]):
        for a in b["audio"].to_pylist():
            if i in tr or i in va:
                out[i in va].append(dict(text=meta[i]["text"], speaker=f"zeroth-{meta[i]['speaker_id']}", audio=decode_audio(io.BytesIO(a["bytes"])), real=True))
            i += 1
    return out


def augment(w, rnd):
    """말 빠르기, 떨림·저역 통과(고령 모사), 거리·버스 소음, 음량. 합성에는 이미 조건이 섞여 있어도 매 회 다르게 만든다."""
    if rnd.random() < 0.5:
        w = signal.resample(w, int(len(w) / rnd.uniform(0.82, 1.15))).astype(np.float32)
    if rnd.random() < 0.2:
        w = elder(w, rnd)
    if rnd.random() < 0.45:
        w = mix(w, rnd.uniform(2, 20), rnd)
    return np.clip(w / (np.abs(w).max() + 1e-9) * rnd.uniform(0.2, 0.95), -1, 1).astype(np.float32)[: 16000 * 29]


def spec_augment(x, rnd):
    x = x.clone()
    for _ in range(2):
        f = rnd.randrange(0, 12); a = rnd.randrange(0, 80 - f); x[:, a:a + f] = 0
    t = rnd.randrange(0, 60); a = rnd.randrange(0, 400); x[:, :, a:a + t] = 0
    return x


@torch.no_grad()
def validate(model, proc, rows, bs=8):
    """(글자 오류율, 문장마다 정답 길이까지만 센 오류율, 전사). 한 문장이 같은 말을 되풀이하면 앞의 값만으로는 모델 전체가 나빠진 것처럼 보인다."""
    model.eval(); e = n = capped = 0; hyps = []
    for i in range(0, len(rows), bs):
        b = rows[i:i + bs]
        f = proc.feature_extractor([r["audio"] for r in b], sampling_rate=16000, return_tensors="pt").input_features
        ids = model.generate(f, language="ko", task="transcribe", max_new_tokens=60, do_sample=False, num_beams=1)
        for r, h in zip(b, proc.batch_decode(ids, skip_special_tokens=True)):
            a, c = cer(r["text"], h); e += a; n += c; capped += min(a, c); hyps.append((r["text"], h.strip()))
    model.train()
    return e / n, capped / n, hyps


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser()
    p.add_argument("--name", required=True); p.add_argument("--init", default="whisper-base"); p.add_argument("--freeze", choices=["none", "encoder"], default="none")
    p.add_argument("--epochs", type=float, default=5); p.add_argument("--lr", type=float, default=3e-5); p.add_argument("--batch", type=int, default=8); p.add_argument("--zeroth", type=int, default=1500)
    p.add_argument("--threads", type=int, default=8); p.add_argument("--evals", type=int, default=10); p.add_argument("--extra", action="store_true", help="이름을 넓힌 합성 명령도 학습에 쓴다"); p.add_argument("--daily", action="store_true", help="병원 이름 없는 짧은 말(ml.daily)을 더한다"); p.add_argument("--probe", type=int, default=0, help="이만큼만 돌려 속도를 잰다")
    a = p.parse_args()
    torch.set_num_threads(a.threads); torch.manual_seed(0); rnd = random.Random(0)
    out = ROOT / f"ml/runs/{a.name}"; out.mkdir(parents=True, exist_ok=True)
    src = ROOT / f"data/cache/models/src/{a.init}"
    src = src if src.exists() else ROOT / f"ml/runs/{a.init}/best"  # 먼저 학습한 가중치에서 이어 갈 수 있다
    proc = WhisperProcessor.from_pretrained(src); proc.tokenizer.set_prefix_tokens(language="korean", task="transcribe", predict_timestamps=False)
    model = WhisperForConditionalGeneration.from_pretrained(src, dtype=torch.float32)
    model.config.use_cache = False; model.config.apply_spec_augment = False
    if a.freeze == "encoder":
        for q in model.model.encoder.parameters():
            q.requires_grad_(False)
    cv, cv_val = common_voice(); z, z_val = zeroth(a.zeroth); syn, syn_val = synthetic("train") + (synthetic("extra") if a.extra else []) + (synthetic("daily") if a.daily else []), synthetic("val"); real, real_val = cv + z, cv_val + z_val
    dev = [dict(text=r["text"], audio=decode_audio(str(ROOT / "ml/audio/dev" / r["file"]))) for r in json.loads((ROOT / "ml/audio/dev/index.json").read_text(encoding="utf-8"))]
    rows = syn + real
    seen, who = {norm(r["text"]) for r in rows}, {r["speaker"] for r in real}
    dev = [r for r in dev if norm(r["text"]) not in seen]; n_val = len(syn_val); syn_val = [r for r in syn_val if norm(r["text"]) not in seen]  # 학습에 있는 문장으로는 고르지 않는다
    assert syn_val and cv_val and z_val and not who & {r["speaker"] for r in real_val} and not [r for r in real_val if norm(r["text"]) in seen], "검증 세트가 비었거나 학습과 겹친다"
    print(f"학습 실제: Common Voice {len(cv)} Zeroth {len(z)}(화자 {len(who)}명) / 검증 실제: Common Voice {len(cv_val)} Zeroth {len(z_val)} / 합성 검증에서 학습과 같은 문장 {n_val - len(syn_val)}개 제외", flush=True)
    print(f"학습 합성 {len(syn)} 실제 {len(real)} / 검증 합성 {len(syn_val)} 실제 {len(real_val)}", flush=True)
    decay = [q for n, q in model.named_parameters() if q.requires_grad and q.ndim > 1]; flat = [q for n, q in model.named_parameters() if q.requires_grad and q.ndim < 2]
    opt = torch.optim.AdamW([dict(params=decay, weight_decay=0.01), dict(params=flat, weight_decay=0.0)], lr=a.lr, betas=(0.9, 0.98))
    per = len(rows) // a.batch; total = int(per * a.epochs); warm = max(20, total // 15)
    sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1, (s + 1) / warm) * (0.05 + 0.95 * 0.5 * (1 + math.cos(math.pi * min(1, s / total)))))
    log, step, best, order = [], 0, 9.0, []
    state = out / "state.pt"
    if state.exists() and not a.probe:  # 도중에 멈춰도 이어서 한다
        s = torch.load(state, weights_only=False); model.load_state_dict(s["model"]); opt.load_state_dict(s["opt"]); sched.load_state_dict(s["sched"])
        step, best, log, order = s["step"], s["best"], s["log"], s["order"]; rnd.setstate(s["rnd"]); print("이어서", step, "/", total, flush=True)

    def check():
        nonlocal best
        (s, sc, sh), (r, rc, rh), (_, dc, dh) = (validate(model, proc, v) for v in (syn_val, real_val, dev)); score = (sc + rc + dc) / 3
        log.append(dict(step=step, val_synthetic_cer=round(s, 4), val_real_cer=round(r, 4), val_synthetic_capped=round(sc, 4), val_real_capped=round(rc, 4), val_new_phrase_capped=round(dc, 4), score=round(score, 4)))
        print(json.dumps(log[-1], ensure_ascii=False), flush=True)
        (out / f"val_{step:05d}.json").write_text(json.dumps(sh + rh + dh, ensure_ascii=False, indent=0), encoding="utf-8")
        if score < best:
            best = score; model.save_pretrained(out / "best"); proc.save_pretrained(out / "best")
        (out / "log.json").write_text(json.dumps(dict(args=vars(a), total_steps=total, log=log), ensure_ascii=False, indent=1), encoding="utf-8")
        torch.save(dict(model=model.state_dict(), opt=opt.state_dict(), sched=sched.state_dict(), step=step, best=best, log=log, order=order, rnd=rnd.getstate()), state)

    if step == 0 and not a.probe:
        check()
    model.train(); t0 = time.time(); start = step; every = max(1, total // a.evals); run = 0.0
    while step < (a.probe or total):
        if len(order) < a.batch:
            order = list(range(len(rows))); rnd.shuffle(order)
        b = [rows[order.pop()] for _ in range(a.batch)]
        f = proc.feature_extractor([augment(r["audio"], rnd) for r in b], sampling_rate=16000, return_tensors="pt").input_features
        lab = proc.tokenizer([r["text"] for r in b], padding=True, return_tensors="pt"); y = lab.input_ids.masked_fill(lab.attention_mask == 0, -100)
        dec = y[:, :-1].masked_fill(y[:, :-1] == -100, proc.tokenizer.pad_token_id); tgt = y[:, 1:].clone(); tgt[:, :3] = -100  # 언어·작업 표시는 맞히게 하지 않는다
        logits = model(input_features=spec_augment(f, rnd), decoder_input_ids=dec).logits
        loss = torch.nn.functional.cross_entropy(logits.flatten(0, 1), tgt.flatten(), ignore_index=-100, label_smoothing=0.05)
        loss.backward(); torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0); opt.step(); sched.step(); opt.zero_grad(set_to_none=True)
        step += 1; run = loss.item() if step == start + 1 else run * 0.95 + loss.item() * 0.05
        if step % 25 == 0 or a.probe:
            print(f"{step}/{total} loss {run:.3f} {(time.time() - t0) / (step - start):.2f}s/step", flush=True)
        if not a.probe and (step % every == 0 or step == total):
            check()
    if not a.probe:
        state.unlink(missing_ok=True); print("끝", best, flush=True)


if __name__ == "__main__":
    main()
