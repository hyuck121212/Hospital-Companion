"""비교할 ASR 모델을 받아 CTranslate2 int8로 변환한다. 원본 가중치는 변환 뒤 지워 디스크를 아낀다.
사용: python -m ml.get_models [이름 ...]"""
import json
import os
import pathlib
import shutil
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
CT2 = ROOT / "data/cache/models/ct2"
os.environ["HF_HOME"] = str(ROOT / "data/cache/hf")
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
MODELS = {  # 이름: (저장소, 표기 라이선스, 설명)
    "whisper-tiny": ("openai/whisper-tiny", "Apache-2.0(MIT 코드)", "다국어 기본"),
    "whisper-base": ("openai/whisper-base", "Apache-2.0(MIT 코드)", "다국어 기본"),
    "whisper-small": ("openai/whisper-small", "Apache-2.0(MIT 코드)", "다국어 기본"),
    "base-komixv2": ("seastar105/whisper-base-komixv2", "표기 없음", "AI Hub 5종 한국어 파인튜닝"),
    "small-komixv2": ("seastar105/whisper-small-komixv2", "표기 없음", "AI Hub 5종 한국어 파인튜닝"),
    "small-sungbeom": ("SungBeom/whisper-small-ko", "Apache-2.0", "AI Hub 다종 한국어 파인튜닝"),
    "small-elder70": ("syp1229/whisper-small-ko-elder70", "Apache-2.0", "AI Hub 고령(70+)로 이름 붙은 파인튜닝(모델카드 설명 불충분)"),
}


def main(names):
    from ctranslate2.converters import TransformersConverter
    from huggingface_hub import snapshot_download
    for n in names or MODELS:
        out = CT2 / n
        if (out / "model.bin").exists():
            print("있음", n); continue
        repo = MODELS[n][0]
        src = pathlib.Path(snapshot_download(repo, local_dir=ROOT / f"data/cache/models/src/{n}", ignore_patterns=[
            "*.msgpack", "*.h5", "*.ot", "runs/*", "*tfevents*", "optimizer.pt", "checkpoint*"] + (
            ["pytorch_model.bin", "model.fp32*"] if repo.startswith(("openai", "syp1229", "seastar105/whisper-small", "seastar105/whisper-base")) else [])))
        if not (src / "tokenizer.json").exists() or not (src / "preprocessor_config.json").exists():
            size = n.split("-")[1] if n.startswith("whisper") else n.split("-")[0]
            from huggingface_hub import hf_hub_download
            for f in ("tokenizer.json", "preprocessor_config.json"):
                if not (src / f).exists():
                    shutil.copy(hf_hub_download(f"openai/whisper-{size}", f), src / f)
        TransformersConverter(str(src), copy_files=["tokenizer.json", "preprocessor_config.json"], low_cpu_mem_usage=True).convert(str(out), quantization="int8", force=True)
        (out / "origin.json").write_text(json.dumps(dict(repo=repo, license=MODELS[n][1], note=MODELS[n][2]), ensure_ascii=False), encoding="utf-8")
        if n not in ("whisper-tiny", "whisper-base", "base-komixv2"):  # 이 셋은 학습 출발점으로 남긴다
            shutil.rmtree(src)
        print("완료", n, round((out / "model.bin").stat().st_size / 1e6), "MB", flush=True)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv[1:])
