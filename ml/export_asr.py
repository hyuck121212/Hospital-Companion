"""학습한 모델을 (1) 평가용 CTranslate2 int8 (2) 브라우저용 ONNX q8로 내보내고, ONNX가 원본과 같은 문장을 내는지 확인한다.

ONNX 변환은 optimum-onnx가 필요해 별도 환경(ml/.venv-export)에서 돈다. README의 '모델 다시 만들기' 참고.
사용: python -m ml.export_asr ct2 base-full | <export 환경 python> ml/export_asr.py onnx base-full
"""
import json
import pathlib
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
WEB = ROOT / "web/public/models/hospital-whisper-ko"


def ct2(name):
    from ctranslate2.converters import TransformersConverter
    src, out = ROOT / f"ml/runs/{name}/best", ROOT / f"data/cache/models/ct2/{name}"
    for f in ("tokenizer.json", "preprocessor_config.json"):  # 새 transformers가 이름을 바꿔 저장하는 파일을 원본에서 채운다
        if not (src / f).exists():
            shutil.copy(ROOT / f"data/cache/models/src/whisper-base/{f}", src / f)
    TransformersConverter(str(src), copy_files=["tokenizer.json", "preprocessor_config.json"], low_cpu_mem_usage=True).convert(str(out), quantization="int8", force=True)
    print("ct2", out)


def onnx(name):
    from onnxruntime.quantization import QuantType, quantize_dynamic
    src, tmp = ROOT / f"ml/runs/{name}/best", ROOT / f"ml/runs/{name}/onnx"
    subprocess.run([sys.executable, "-m", "optimum.exporters.onnx", "--model", str(src), "--task", "automatic-speech-recognition-with-past", str(tmp)], check=True)
    (WEB / "onnx").mkdir(parents=True, exist_ok=True)
    for f in ("encoder_model", "decoder_model_merged"):
        # Conv는 q8에서 정확도 손실이 커서 그대로 둔다. MatMulConstBOnly는 transformers.js 변환 관례와 같다.
        quantize_dynamic(str(tmp / f"{f}.onnx"), str(WEB / f"onnx/{f}_quantized.onnx"), weight_type=QuantType.QInt8 if f == "decoder_model_merged" else QuantType.QUInt8,
                         op_types_to_quantize=["MatMul", "Gather"] if f != "encoder_model" else ["MatMul"], extra_options=dict(EnableSubgraph=True, MatMulConstBOnly=True))
        print(f, round((WEB / f"onnx/{f}_quantized.onnx").stat().st_size / 1e6, 1), "MB")
    for f in ("config.json", "generation_config.json", "preprocessor_config.json", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json", "vocab.json", "merges.txt", "normalizer.json", "added_tokens.json"):
        if (tmp / f).exists():
            shutil.copy(tmp / f, WEB / f)
    (WEB / "origin.json").write_text(json.dumps(dict(run=name, base="openai/whisper-base"), ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    dict(ct2=ct2, onnx=onnx)[sys.argv[1]](sys.argv[2])
