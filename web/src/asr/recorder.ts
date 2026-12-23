export interface Heard { audio: Float32Array; reason: 'silence' | 'limit' | 'manual' | 'nothing' }
export interface Recording { done: Promise<Heard>; stop(): void; cancel(): void }
const RATE = 16000;

/** 말끝 판정: 주변 소음에 맞춰 기준을 정하고, 말이 느린 분을 위해 2초 동안 조용해야 끝난 것으로 본다. */
export class EndDetector {
  private floor = 0.01; private quiet = 0; private spoke = 0; private t = 0;
  constructor(readonly silenceS = 2, readonly waitS = 8, readonly maxS = 14) {}
  push(rms: number, dt: number): 'go' | 'silence' | 'limit' | 'nothing' {
    this.t += dt;
    const loud = rms > Math.max(0.012, this.floor * 2.6);
    if (!loud) this.floor = this.floor * 0.95 + rms * 0.05;
    else if (this.t < 0.3) this.floor = Math.min(0.05, rms * 0.6); // 시작하자마자 시끄러우면 그것이 주변 소음
    if (loud) { this.spoke += dt; this.quiet = 0; } else this.quiet += dt;
    if (this.t >= this.maxS) return this.spoke > 0.2 ? 'limit' : 'nothing';
    if (this.spoke > 0.2 && this.quiet >= this.silenceS) return 'silence';
    return this.spoke <= 0.2 && this.t >= this.waitS ? 'nothing' : 'go';
  }
}
export function resample(x: Float32Array, from: number): Float32Array {
  if (from === RATE) return x;
  const r = from / RATE, out = new Float32Array(Math.floor(x.length / r));
  for (let i = 0; i < out.length; i++) { // 구간 평균으로 낮춰 고음 겹침을 줄인다
    const a = Math.floor(i * r), b = Math.max(a + 1, Math.min(x.length, Math.floor((i + 1) * r))); let s = 0;
    for (let k = a; k < b; k++) s += x[k];
    out[i] = s / (b - a);
  }
  return out;
}
const TAP = `registerProcessor('tap', class extends AudioWorkletProcessor { process(i) { if (i[0][0]) this.port.postMessage(i[0][0].slice()); return true; } });`;

export async function record(onLevel: (v: number) => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const ctx = new AudioContext(), url = URL.createObjectURL(new Blob([TAP], { type: 'text/javascript' }));
  const chunks: Float32Array[] = [], end = new EndDetector();
  let finish!: (h: Heard) => void, over = false;
  const done = new Promise<Heard>(r => { finish = r; });
  const close = (reason: Heard['reason']) => {
    if (over) return; over = true;
    stream.getTracks().forEach(t => t.stop()); void ctx.close(); onLevel(0);
    const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0)); let p = 0;
    for (const c of chunks) { all.set(c, p); p += c.length; }
    chunks.length = 0;
    finish({ audio: reason === 'nothing' ? new Float32Array(0) : resample(all, ctx.sampleRate), reason });
  };
  try { await ctx.audioWorklet.addModule(url); } catch (e) { close('nothing'); throw e; } finally { URL.revokeObjectURL(url); }
  const node = new AudioWorkletNode(ctx, 'tap');
  let acc: Float32Array[] = [], n = 0;
  node.port.onmessage = (e: MessageEvent<Float32Array>) => {
    if (over) return;
    chunks.push(e.data); acc.push(e.data); n += e.data.length;
    if (n < ctx.sampleRate / 10) return;
    let s = 0; for (const c of acc) for (const v of c) s += v * v;
    const rms = Math.sqrt(s / n), dt = n / ctx.sampleRate; acc = []; n = 0;
    onLevel(Math.min(1, rms * 9));
    const r = end.push(rms, dt); if (r !== 'go') close(r);
  };
  ctx.createMediaStreamSource(stream).connect(node);
  return { done, stop: () => close('manual'), cancel: () => close('nothing') };
}
