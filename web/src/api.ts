import type { Board, NearStop } from './engine/board';
import type { Place, PlanResult, Prefs } from './engine/types';
import { record, type Recording } from './asr/recorder';

export const BASE = new URL('./', document.baseURI).href;
export const ASR_MODEL = 'hospital-whisper-ko';

/* ---------- 경로 계산 ---------- */
const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
let seq = 0; const waiting = new Map<number, [(v: unknown) => void, (e: Error) => void]>();
export let routes: Set<string> | undefined;
export const engine: Promise<void> = new Promise((ok, no) => {
  w.onmessage = e => {
    const m = e.data;
    if (m.type === 'ready') { routes = new Set(m.routes); ok(); } else if (m.type === 'failed') no(new Error(m.error));
    else { const p = waiting.get(m.id); waiting.delete(m.id); if (m.error) p?.[1](new Error(m.error)); else p?.[0](m.out); }
  };
  w.onerror = () => no(new Error('경로 계산기를 시작하지 못했습니다'));
});
engine.catch(() => {});
w.postMessage({ type: 'init', base: BASE + 'data/' });
async function call<T>(m: object): Promise<T> { await engine; const id = ++seq; return new Promise<T>((a, b) => { waiting.set(id, [a as (v: unknown) => void, b]); w.postMessage({ ...m, id }); }); }
export const plan = (from: Place, to: Place, when: Date, prefs: Prefs) => call<PlanResult>({ type: 'plan', from, to, when: when.getTime(), prefs });
export const near = (lat: number, lon: number, limit = 5) => call<NearStop[]>({ type: 'near', lat, lon, limit });
export const departures = (stopId: string, when: Date) => call<Board[]>({ type: 'departures', stopId, when: when.getTime() });
export const places = (q: string) => call<Place[]>({ type: 'places', q });

/** 예약 시각 20분 전까지 도착하려면 언제 나서야 하는가 */
export async function leaveBy(from: Place, to: Place, at: Date, prefs: Prefs, early = 20): Promise<{ leave: Date; result: PlanResult } | null> {
  const target = at.getTime() - early * 60e3; let start = target - 60 * 60e3;
  for (let i = 0; i < 6; i++) {
    const r = await plan(from, to, new Date(start), prefs);
    if (!r.recommended) { if (r.status !== 'no_service') return null; start -= 30 * 60e3; continue; }
    const end = start + r.recommended.minutes * 60e3;
    if (end <= target) return { leave: new Date(start), result: r };
    start -= Math.max(5 * 60e3, end - target);
  }
  return null;
}

/* ---------- 실시간 도착(서버 연결 시에만) ---------- */
export interface Live { route: string; minutes: number; stopsLeft: number; lowFloor: boolean | null; at: string }
let apiBase: string | null = null;
export const liveReady: Promise<boolean> = fetch(BASE + 'config.json').then(r => r.ok ? r.json() : null).then(async c => {
  if (!c?.apiBase) return false;
  const h = await fetch(c.apiBase + '/health').then(r => r.json());
  if (h.realtime) apiBase = c.apiBase; return !!h.realtime;
}).catch(() => false);
export async function live(stopId: string): Promise<Live[] | null> {
  await liveReady; if (!apiBase) return null;
  try { const r = await fetch(`${apiBase}/arrivals/${encodeURIComponent(stopId)}`); return r.ok ? await r.json() : null; } catch { return null; }
}

/* ---------- 듣기 ---------- */
let asr: Worker | null = null, asrReady: Promise<void> | null = null; const texts = new Map<number, [(t: string) => void, (e: Error) => void]>();
export function loadAsr(onProgress?: (r: number) => void): Promise<void> {
  if (asrReady) return asrReady;
  asr = new Worker(new URL('./asr/worker.ts', import.meta.url), { type: 'module' });
  asrReady = new Promise<void>((ok, no) => {
    const fail = (t: string) => { asr?.terminate(); asr = null; asrReady = null; for (const p of texts.values()) p[1](new Error(t)); texts.clear(); no(new Error(t)); };
    asr!.onmessage = e => {
      const m = e.data;
      if (m.type === 'progress') onProgress?.(m.loaded / m.total);
      else if (m.type === 'ready') ok(); else if (m.type === 'failed') fail(m.error);
      else { const p = texts.get(m.id); texts.delete(m.id); if (m.error) p?.[1](new Error(m.error)); else p?.[0](m.text); }
    };
    asr!.onerror = () => fail('음성인식기를 시작하지 못했습니다');
  });
  asr.postMessage({ type: 'load', base: BASE, model: ASR_MODEL });
  return asrReady;
}
async function transcribe(audio: Float32Array): Promise<string> {
  await loadAsr(); const id = ++seq;
  return new Promise((a, b) => { texts.set(id, [a, b]); asr!.postMessage({ type: 'run', id, audio }, [audio.buffer]); });
}
export type EarState = 'starting' | 'listening' | 'thinking';
export interface Ear { text: Promise<string>; stop(): void; cancel(): void }
interface BrowserSR { lang: string; interimResults: boolean; maxAlternatives: number; start(): void; stop(): void; abort(): void; onresult: ((e: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null; onstart: (() => void) | null }
const SR = () => { const g = window as unknown as Record<string, new () => BrowserSR>; return g.SpeechRecognition ?? g.webkitSpeechRecognition; };
export const hasBrowserSpeech = () => !!SR();
export const hasMic = () => !!navigator.mediaDevices?.getUserMedia && typeof AudioWorkletNode !== 'undefined';

/** state는 돌려준 뒤에만 부른다. 부르는 쪽이 어느 듣기의 알림인지 가려야 하기 때문이다. */
export function listen(mode: 'device' | 'browser', state: (s: Exclude<EarState, 'starting'>) => void, level: (v: number) => void): Ear {
  if (mode === 'browser') {
    const r = new (SR())(); r.lang = 'ko-KR'; r.interimResults = false; r.maxAlternatives = 1; let out = '';
    const text = new Promise<string>((ok, no) => {
      r.onstart = () => state('listening'); r.onresult = e => { out = e.results[0][0].transcript; };
      r.onerror = e => e.error === 'no-speech' || e.error === 'aborted' ? ok('') : no(new Error(e.error)); r.onend = () => ok(out);
    });
    r.start(); return { text, stop: () => r.stop(), cancel: () => r.abort() };
  }
  let rec: Recording | null = null, dropped = false;
  const text = (async () => {
    void loadAsr().catch(() => {});
    rec = await record(level); if (dropped) rec.cancel();
    state('listening');
    const h = await rec.done; if (dropped || h.audio.length < 4800) return '';
    state('thinking'); const t = await transcribe(h.audio); return dropped ? '' : t;
  })();
  return { text, stop: () => rec?.stop(), cancel: () => { dropped = true; rec?.cancel(); } };
}

/* ---------- 위치 ---------- */
export const locate = (): Promise<{ lat: number; lon: number; acc: number }> => new Promise((ok, no) => navigator.geolocation
  ? navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }), no, { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 }) : no(new Error('위치 기능 없음')));
/** 자료가 있는 대구권 안인가 */
export const inArea = (p: { lat: number; lon: number }) => p.lat > 35.58 && p.lat < 36.35 && p.lon > 128.3 && p.lon < 128.95;
