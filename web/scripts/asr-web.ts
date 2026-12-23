/** 배포할 ONNX q8 모델을 브라우저와 같은 라이브러리로 평가한다: npx tsx scripts/asr-web.ts 세트파일.json 출력이름 [개수] */
import { env, pipeline } from '@huggingface/transformers';
import { readFileSync, writeFileSync } from 'node:fs';
env.allowRemoteModels = false; env.localModelPath = new URL('../public/models/', import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1');
const [list, tag, limit] = process.argv.slice(2), dir = new URL('../../data/eval/', import.meta.url);
const rows = (JSON.parse(readFileSync(list, 'utf8')) as { set: string; ref: string; pcm: string; [k: string]: unknown }[]).slice(0, limit ? +limit : undefined);
const asr = await pipeline('automatic-speech-recognition', 'hospital-whisper-ko', { dtype: 'q8', device: 'cpu' });
const norm = (s: string) => s.toLowerCase().replace(/[^가-힣a-z0-9]/g, '');
const cer = (a: string, b: string) => { let p = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + +(a[i - 1] !== b[j - 1])); p = c; } return p[b.length]; };
const out = [];
for (const r of rows) {
  const b = readFileSync(r.pcm), a = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), t = performance.now();
  const hyp = ((await asr(a, { language: 'ko', task: 'transcribe', max_new_tokens: 60 } as object)) as { text: string }).text.trim(), x = norm(r.ref), { pcm: _, ...rest } = r;
  out.push({ ...rest, hyp, s: +((performance.now() - t) / 1000).toFixed(3), errs: [cer(x, norm(hyp)), x.length] });
}
const summary: Record<string, unknown> = {};
for (const s of new Set(out.map(r => r.set))) { const q = out.filter(r => r.set === s); summary[s] = { n: q.length, cer: +(q.reduce((n, r) => n + r.errs[0], 0) / q.reduce((n, r) => n + r.errs[1], 0)).toFixed(4), exact: +(q.filter(r => !r.errs[0]).length / q.length).toFixed(3) }; }
const lat = out.map(r => r.s).sort((a, b) => a - b); summary.latency_s = { p50: lat[lat.length >> 1], p95: lat[Math.floor(lat.length * 0.95)] };
writeFileSync(new URL(`asr_${tag}_web-q8.json`, dir), JSON.stringify({ model: 'web-q8', summary, rows: out })); console.log(JSON.stringify(summary));
