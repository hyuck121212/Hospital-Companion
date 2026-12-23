import { Network } from '../src/engine/network';
import { Planner } from '../src/engine/planner';
import type { RawAccess, TransitData } from '../src/engine/types';
import { FLAG, WalkGraph } from '../src/engine/walk';

/** 시험용 작은 도시. 0=집, 1=정류장 가, 2=정류장 나, 3=병원, 4=갑역 1번 출입구, 5=갑역 2번 출입구, 6=을역 1번 출입구 */
export const N = [[128.6, 35.86], [128.602, 35.86], [128.65, 35.86], [128.6515, 35.86], [128.6, 35.8609], [128.6, 35.858], [128.6505, 35.8605]] as const;
export function walkBuffer(edges: [number, number, number, number][]): ArrayBuffer {
  const n = N.length, m = edges.length, b = new ArrayBuffer(12 + 8 * n + 8 * m + 2 * n + 2 * m + m + n), v = new DataView(b); let o = 0;
  for (const c of 'HCW1') v.setUint8(o++, c.charCodeAt(0));
  v.setUint32(4, n, true); v.setUint32(8, m, true); o = 12;
  for (const p of N) { v.setUint32(o, Math.round((p[0] - 128) * 1e6), true); o += 4; } for (const p of N) { v.setUint32(o, Math.round((p[1] - 35) * 1e6), true); o += 4; }
  for (const e of edges) { v.setUint32(o, e[0], true); o += 4; } for (const e of edges) { v.setUint32(o, e[1], true); o += 4; }
  for (let i = 0; i < n; i++) { v.setInt16(o, 0, true); o += 2; } for (const e of edges) { v.setUint16(o, e[2] * 10, true); o += 2; }
  for (const e of edges) v.setUint8(o++, e[3]); for (let i = 0; i < n; i++) v.setUint8(o++, 1);
  return b;
}
export interface Opt { homeToExit1?: number; bus?: boolean; access?: 'confirmed' | 'unverified'; lastBus?: number; exit2?: boolean; subwayUntil?: number }
export function tiny({ homeToExit1 = 0, bus = true, access = 'confirmed', lastBus = 1380, exit2 = false, subwayUntil = 23 * 3600 }: Opt = {}): Planner {
  const edges: [number, number, number, number][] = [[0, 1, 300, 0], [2, 3, 150, 0], [0, 4, 100, homeToExit1], [6, 3, 60, 0]]; if (exit2) edges.push([0, 5, 250, 0]);
  const at = (i: number) => [N[i][1], N[i][0]] as const, acc = (s: string, d: 'up' | 'down', e: string): RawAccess => ({ l: 1, s, d, e, v: access, n: 2, w: ['(1F)1번출입구-(B1)', '(B1)대합실-(B2)승강장'], o: [] });
  const trips: TransitData['trips'] = []; for (let t = 6 * 3600, k = 0; t < subwayUntil; t += 600, k++) trips.push([1, 'down', 'weekday', 'T' + k, [[0, t, t + 30], [1, t + 600, t + 630]]]);
  const t: TransitData = {
    stops: [['s1', '정류장가', ...at(1), 1, 0], ['s2', '정류장나', ...at(2), 2, 0]],
    groups: bus ? [{ r: '100', d: '정방향', day: 'all', s: [[0, 360, lastBus, 60, 15], [1, 385, lastBus + 25, 60, 15]], p: [[[0, 0], [1, 25]]] }] : [],
    stations: [['1-갑', 1, '갑', '053-000-0001', ...at(4)], ['1-을', 1, '을', '053-000-0002', ...at(6)]], trips,
    exits: [['갑', '1', ...at(4), 4, 0, 40, true, false, ''], ['갑', '2', ...at(5), 5, 0, 40, true, false, ''], ['을', '1', ...at(6), 6, 0, 40, true, false, '']],
    access: [acc('갑', 'down', '1'), acc('갑', 'down', '2'), acc('을', 'down', '1')], transfers: [], holidays: { '2026-12-25': '성탄절' },
  };
  return new Planner(new Network(t, new WalkGraph(walkBuffer(edges))));
}
export const HOME = { name: '집', lat: N[0][1], lon: N[0][0] }, HOSPITAL = { name: '병원', lat: N[3][1], lon: N[3][0] };
export const TEN = new Date(2026, 11, 22, 10, 0), STEPS = FLAG.STEPS;
