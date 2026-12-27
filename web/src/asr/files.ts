/** 음성 모델의 큰 파일과 크기(바이트). 받은 양을 보여 주는 데 쓴다. 모델을 바꾸면 tests/lib.test.ts가 틀린 크기를 잡아낸다. */
export const MODEL_FILES: Record<string, number> = { 'encoder_model_quantized.onnx': 25871594, 'decoder_model_merged_quantized.onnx': 52781630 };
export const MODEL_BYTES = Object.values(MODEL_FILES).reduce((a, b) => a + b, 0);
