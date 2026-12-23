/** 기기 안 음성인식(Whisper ONNX q8). 모델과 실행 파일을 모두 이 사이트에서만 받고, 음성은 어디로도 보내지 않는다. */
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
self.onmessage = async (e: MessageEvent<{ type: 'load'; base: string; model: string } | { type: 'run'; id: number; audio: Float32Array }>) => {
  const m = e.data;
  if (m.type === 'load') {
    env.allowRemoteModels = false; env.useBrowserCache = false; // 저장은 서비스워커가 맡는다
    env.allowLocalModels = true; env.localModelPath = m.base + 'models/';
    env.backends.onnx.wasm!.wasmPaths = m.base + 'ort/';
    env.backends.onnx.wasm!.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    const seen = new Map<string, [number, number]>();
    asr = pipeline('automatic-speech-recognition', m.model, {
      device: 'wasm', dtype: 'q8',
      progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status !== 'progress' || !p.file || !p.total) return;
        seen.set(p.file, [p.loaded ?? 0, p.total]);
        let a = 0, b = 0; for (const [x, y] of seen.values()) { a += x; b += y; }
        self.postMessage({ type: 'progress', loaded: a, total: b });
      },
    }) as Promise<AutomaticSpeechRecognitionPipeline>;
    asr.then(() => self.postMessage({ type: 'ready' }), err => { asr = null; self.postMessage({ type: 'failed', error: String(err) }); });
    return;
  }
  try {
    if (!asr) throw new Error('모델이 준비되지 않았습니다');
    const t0 = performance.now(), out = await (await asr)(m.audio, { language: 'ko', task: 'transcribe', max_new_tokens: 60 } as object);
    self.postMessage({ type: 'text', id: m.id, text: (Array.isArray(out) ? out[0] : out).text.trim(), ms: performance.now() - t0 });
  } catch (err) { self.postMessage({ type: 'text', id: m.id, error: String(err) }); }
};
