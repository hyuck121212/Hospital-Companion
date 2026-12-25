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


def share_embedding(path):
    """whisper는 입력 임베딩과 출력층이 같은 가중치인데 양자화하면 두 벌(26.5MB씩)이 된다. 출력층 것만 남기고 임베딩은 거기서 뽑아 쓴다."""
    import onnx as ox
    from onnx import helper
    m = ox.load(str(path)); g = m.graph
    size = {t.name: list(t.dims) for t in g.initializer}
    emb = "model.decoder.embed_tokens.weight_merged_0"
    v, d = size[emb + "_quantized"]
    out = next(n for n, s in size.items() if s == [d, v]); base = out.removesuffix("_quantized")
    for a in g.node[-1].attribute if g.node[-1].op_type == "If" else [a for n in g.node if n.op_type == "If" for a in n.attribute]:
        nodes = []
        for n in a.g.node:
            if n.op_type == "Gather" and n.input[0] == emb + "_quantized":
                y = n.output[0]
                nodes += [helper.make_node("Gather", [out, n.input[1]], [y + "_t"], name=n.name + "_shared", axis=1), helper.make_node("Transpose", [y + "_t"], [y], name=n.name + "_shared_t", perm=[1, 2, 0])]
                continue
            if n.op_type == "DequantizeLinear" and n.input[1] == emb + "_scale":
                n.input[1], n.input[2] = base + "_scale", base + "_zero_point"
            nodes.append(n)
        del a.g.node[:]; a.g.node.extend(nodes)
    keep = [t for t in g.initializer if not t.name.startswith(emb)]
    del g.initializer[:]; g.initializer.extend(keep)
    ox.checker.check_model(m); ox.save(m, str(path))
    print("임베딩 공유 뒤", round(path.stat().st_size / 1e6, 1), "MB")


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
    share_embedding(WEB / "onnx/decoder_model_merged_quantized.onnx")
    for f in ("config.json", "generation_config.json", "preprocessor_config.json"):
        shutil.copy(tmp / f, WEB / f)
    for f in ("tokenizer.json", "tokenizer_config.json"):  # 낱말 목록은 원본과 같다
        shutil.copy(ROOT / f"data/cache/models/src/whisper-base/{f}", WEB / f)
    shutil.rmtree(tmp)  # 중간 파일 1GB
    (WEB / "origin.json").write_text(json.dumps(dict(run=name, base="openai/whisper-base"), ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    dict(ct2=ct2, onnx=onnx)[sys.argv[1]](sys.argv[2])
