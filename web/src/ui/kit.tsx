import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import type { Itinerary, Place } from '../engine/types';
import type { Hospital, HospitalMatcher, Match } from '../nlu/hospitals';
import type { Understanding } from '../nlu/intent';
import type { Saved } from '../lib/store';

export type Purpose = 'go' | 'call' | 'book' | 'hours';
export type Screen =
  | { n: 'home' } | { n: 'type' } | { n: 'pick'; matches: Match[]; text: string; then: Purpose } | { n: 'hospital'; h: Hospital; then: Purpose }
  | { n: 'dept'; dept: string } | { n: 'origin'; to: Place; hid: string | null; busOnly?: boolean } | { n: 'routes'; from: Place; to: Place; hid: string | null; busOnly?: boolean }
  | { n: 'guide' } | { n: 'favorites' } | { n: 'appts' } | { n: 'appt'; h: Hospital | null; id: string | null } | { n: 'setHome' } | { n: 'settings' } | { n: 'voice' }
  | { n: 'emergency' } | { n: 'help' } | { n: 'data' } | { n: 'buses'; bus: string | null };
export interface Trip { it: Itinerary; from: Place; to: Place; hid: string | null; step: number; startedAt: number }
export interface Ctx {
  saved: Saved; update(p: Partial<Saved>): void; go(s: Screen): void; back(): void; home(): void; replace(s: Screen): void;
  say(t: string): Promise<void>; ask(t: string): void; mic(): void;
  hospitals: Hospital[]; departments: string[]; matcher: HospitalMatcher | null; trip: Trip | null; setTrip(t: Trip | null): void;
  /** 화면별 음성 명령. true를 돌려주면 공통 처리를 하지 않는다. */
  onVoice(f: ((u: Understanding) => boolean) | null): void;
}
export const C = createContext<Ctx>(null!);
export const useApp = () => useContext(C);
export function useVoice(f: (u: Understanding) => boolean) {
  const app = useApp(), ref = useRef(f); ref.current = f;
  useEffect(() => { app.onVoice(u => ref.current(u)); return () => app.onVoice(null); }, []); // eslint-disable-line
}
export const byId = (hs: Hospital[], id: string | null) => id ? hs.find(h => h.id === id) ?? null : null;
export const toPlace = (h: Hospital): Place => ({ name: h.d, lat: h.y, lon: h.x });
export const tel = (n: string) => 'tel:' + n.replace(/[^\d+]/g, '');

/** 화면이 바뀌면 제목으로 초점을 옮겨 화면낭독기가 새 화면을 읽게 한다 */
export function Title({ children }: { children: ReactNode }) {
  const r = useRef<HTMLHeadingElement>(null);
  useEffect(() => { r.current?.focus({ preventScroll: true }); scrollTo(0, 0); }, []);
  return <h1 ref={r} tabIndex={-1}>{children}</h1>;
}
export const Note = ({ kind = '', children }: { kind?: '' | 'warn' | 'err'; children: ReactNode }) =>
  <div className={`note ${kind}`} role={kind === 'err' ? 'alert' : undefined}><span className="ic" aria-hidden="true">{kind ? '⚠' : 'ⓘ'}</span><div>{children}</div></div>;
const P: Record<string, string> = {
  mic: 'M12 15a4 4 0 0 0 4-4V6a4 4 0 0 0-8 0v5a4 4 0 0 0 4 4Zm7-4a7 7 0 0 1-14 0M12 18v4M8 22h8', home: 'M3 11 12 3l9 8M5 10v11h14V10M10 21v-6h4v6', star: 'm12 3 2.8 5.8 6.2.9-4.5 4.4 1 6.3-5.5-3-5.5 3 1-6.3L3 9.700l6.200-.9Z',
  phone: 'M5 3h4l2 6-3 2a14 14 0 0 0 5 5l2-3 6 2v4a2 2 0 0 1-2 2A18 18 0 0 1 3 5a2 2 0 0 1 2-2Z', bus: 'M5 4h14v13H5ZM5 11h14M8 17v3M16 17v3M8.500 14h.01M15.500 14h.01', cal: 'M4 6h16v15H4ZM4 10h16M8 3v5M16 3v5', cog: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.300-1 .8-1 1.700M12 17h.01', again: 'M4 12a8 8 0 1 0 3-6.200L4 8M4 3v5h5', back: 'M15 5l-7 7 7 7', pen: 'M4 20h4L20 8l-4-4L4 16Z', pin: 'M12 21s7-6 7-12a7 7 0 0 0-14 0c0 6 7 12 7 12ZM12 11.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5', stop: 'M6 6h12v12H6Z',
};
export const Icon = ({ n, size = 34 }: { n: keyof typeof P | string; size?: number }) =>
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}><path d={P[n]} /></svg>;

const DAYS = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
export function todayHours(h: Hospital, now = new Date()): string | null {
  if (!h.h) return null;
  const d = now.getDay(), v = h.h.week[String(d === 0 ? 7 : d)] ?? h.h.week[String(d)];
  if (d === 0 && !h.h.week['7'] && !h.h.week['0']) return `일요일: ${h.h.sunday ?? '진료 시간 자료 없음'}`;
  return v ? `${DAYS[d]} ${v[0]}부터 ${v[1]}까지` : `${DAYS[d]}: 진료 시간 자료 없음`;
}
