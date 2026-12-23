import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS as P } from '../src/engine/types';
import { HOME, HOSPITAL, STEPS, TEN, tiny } from './tiny';
import { busDeparture, type BusPattern } from '../src/engine/network';

const kinds = (r: ReturnType<ReturnType<typeof tiny>['plan']>) => r.recommended?.legs.map(l => l.kind).filter(k => k !== 'walk').join();
describe('계단 회피', () => {
  it('확인된 무계단 역 길이 더 짧으면 지하철을 고른다', () => { const r = tiny().plan(HOME, HOSPITAL, TEN, P); expect(kinds(r)).toBe('subway'); expect(r.recommended).toMatchObject({ stairs: 0, stepFree: true }); });
  it('역까지 가는 길에 계단이 있으면 더 걷더라도 버스를 고른다', () => { const r = tiny({ homeToExit1: STEPS }).plan(HOME, HOSPITAL, TEN, P); expect(kinds(r)).toBe('bus'); expect(r.recommended!.stairs).toBe(0); });
  it('계단 없는 다른 출입구가 있으면 그 출입구로 안내한다', () => { const r = tiny({ homeToExit1: STEPS, bus: false, exit2: true }).plan(HOME, HOSPITAL, TEN, P), w = r.recommended!.legs[0]; expect(w.kind === 'walk' && w.exitTo?.exit).toBe('2'); });
  it('계단뿐이면 길을 주지 않고 이유만 알린다', () => { const r = tiny({ homeToExit1: STEPS, bus: false }).plan(HOME, HOSPITAL, TEN, P); expect(r).toMatchObject({ status: 'no_step_free', recommended: null, all: [] }); });
  it('역 안 동선이 확인되지 않으면 무계단으로 치지 않는다', () => { const r = tiny({ access: 'unverified', bus: false }).plan(HOME, HOSPITAL, TEN, P); expect(r.status).toBe('no_step_free'); });
  it('계단을 직접 허용하면 계단 수를 밝힌다', () => { const r = tiny({ homeToExit1: STEPS, bus: false }).plan(HOME, HOSPITAL, TEN, { ...P, avoidStairs: false }); expect(r.status).toBe('ok'); expect(r.recommended!.stairs).toBeGreaterThan(0); });
});
describe('운행과 제한', () => {
  it('버스만 고르면 지하철을 쓰지 않는다', () => expect(kinds(tiny().plan(HOME, HOSPITAL, TEN, { ...P, busOnly: true }))).toBe('bus'));
  it('막차가 지나면 길을 만들지 않는다', () => { const r = tiny({ lastBus: 600, subwayUntil: 10 * 3600 }).plan(HOME, HOSPITAL, new Date(2026, 11, 22, 11, 0), P); expect(r).toMatchObject({ status: 'no_service', recommended: null }); });
  it('공휴일 시간표가 없으면 지하철을 지어내지 않는다', () => expect(kinds(tiny().plan(HOME, HOSPITAL, new Date(2026, 11, 25, 10, 0), P))).toBe('bus'));
  it('걷기 한도를 넘으면 한도 때문이라고 알린다', () => { const r = tiny({ homeToExit1: STEPS }).plan(HOME, HOSPITAL, TEN, { ...P, maxWalkM: 200, maxContinuousWalkM: 200 }); expect(r.recommended).toBeNull(); expect(['walk_limit', 'no_step_free']).toContain(r.status); });
  it('새벽 1시는 전날 운행으로 계산한다', () => { const s = tiny().net.service(new Date(2026, 11, 26, 1, 0)); expect(s).toMatchObject({ day: 'holiday', seconds: 25 * 3600 }); });
  it('열차는 타는 시각 이후에 떠나고 시간이 거꾸로 가지 않는다', () => { let t = 0; for (const l of tiny().plan(HOME, HOSPITAL, TEN, P).recommended!.legs) if (l.kind === 'bus' || l.kind === 'subway') { expect(l.depart).toBeGreaterThanOrEqual(t); expect(l.arrive).toBeGreaterThan(l.depart); t = l.arrive; } });
  it('배차는 타는 곳과 내리는 곳 가운데 불리한 쪽으로 본다', () => {
    const p = { off: [0, 600], first: [21600, 22200], last: [80000, 50600], trips: [60, 20], headway: [600, 1800] } as unknown as BusPattern;
    expect(busDeparture(p, 0, 1, 30000)).toEqual({ depart: 30900, maxWait: 1800 }); expect(busDeparture(p, 0, 1, 50001)).toBeNull();
  });
});
