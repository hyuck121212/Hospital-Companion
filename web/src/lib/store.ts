import { DEFAULT_PREFS, type Place, type Prefs } from '../engine/types';

export interface Appointment { id: string; hospitalId: string; hospital: string; when: string; department: string; memo: string; status: 'preparing' | 'confirmed' }
export interface Saved {
  home: Place | null; favorites: string[]; appointments: Appointment[]; prefs: Prefs;
  ui: { scale: number; contrast: boolean; rate: number; muted: boolean };
  consent: { deviceModel: boolean; browserSpeech: boolean; location: boolean };
  guardianTel: string;
}
const KEY = 'hospital-companion/v1';
export const EMPTY: Saved = {
  home: null, favorites: [], appointments: [], prefs: DEFAULT_PREFS, ui: { scale: 1, contrast: false, rate: 0.9, muted: false },
  consent: { deviceModel: false, browserSpeech: false, location: false }, guardianTel: '',
};
/** 이 기기의 localStorage에만 저장한다. 서버로 보내지 않는다. */
export function load(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...EMPTY, ...v, prefs: { ...DEFAULT_PREFS, ...v.prefs }, ui: { ...EMPTY.ui, ...v.ui }, consent: { ...EMPTY.consent, ...v.consent } };
  } catch { return EMPTY; }
}
export function save(s: Saved) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 저장 공간이 막힌 브라우저: 이번 방문 동안만 유지 */ } }
export function wipe() { try { localStorage.removeItem(KEY); } catch { /* 위와 같음 */ } }
