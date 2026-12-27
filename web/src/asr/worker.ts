/** 기기 안 음성인식(Whisper ONNX q8). 모델과 실행 파일을 모두 이 사이트에서만 받고, 음성은 어디로도 보내지 않는다. */
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import { MODEL_BYTES, MODEL_FILES } from './files';

let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
self.onmessage = async (e: MessageEvent<{ type: 'load'; base: string; model: string } | { type: 'run'; id: number; audio: Float32Array }>) => {
  const m = e.data;
  if (m.type === 'load') {
    env.allowRemoteModels = false; env.useBrowserCache = false; // 저장은 서비스워커가 맡는다
    env.allowLocalModels = true; env.localModelPath = new URL(m.base + 'models/', self.location.href).pathname; // http로 시작하는 주소를 주면 라이브러리가 전처리·글자 파일을 '없음'으로 보고 건너뛴다
    env.backends.onnx.wasm!.wasmPaths = m.base + 'ort/';
    env.backends.onnx.wasm!.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    // 라이브러리의 progress_callback을 쓰면 크기를 알아보려고 모델 전체를 한 번 더 받는다. 그래서 받는 양을 여기서 직접 센다.
    let loaded = 0;
    env.fetch = async (u: string | URL | Request, init?: RequestInit) => {
      const r = await fetch(u, init), size = MODEL_FILES[String(u).split('/').pop()!]; if (!size || !r.ok || !r.body) return r;
      const headers = new Headers(r.headers); headers.set('Content-Length', String(size));
      const count = new TransformStream<Uint8Array, Uint8Array>({ transform(c, to) { loaded += c.byteLength; self.postMessage({ type: 'progress', loaded, total: MODEL_BYTES }); to.enqueue(c); } });
      return new Response(r.body.pipeThrough(count), { status: r.status, headers });
    };
    asr = pipeline('automatic-speech-recognition', m.model, { device: 'wasm', dtype: 'q8' }) as Promise<AutomaticSpeechRecognitionPipeline>;
    asr.then(() => self.postMessage({ type: 'ready' }), err => { asr = null; self.postMessage({ type: 'failed', error: String(err) }); });
    return;
  }
  try {
    if (!asr) throw new Error('모델이 준비되지 않았습니다');
    const t0 = performance.now(), out = await (await asr)(m.audio, { language: 'ko', task: 'transcribe', max_new_tokens: 60 } as object);
    self.postMessage({ type: 'text', id: m.id, text: (Array.isArray(out) ? out[0] : out).text.trim(), ms: performance.now() - t0 });
  } catch (err) { self.postMessage({ type: 'text', id: m.id, error: String(err) }); }
};
