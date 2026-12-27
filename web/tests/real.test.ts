import { beforeAll, describe, expect, it } from 'vitest';
import { hospitals, nodePlanner, read } from '../scripts/node-planner';
import { findPlaces } from '../src/engine/board';
import type { Planner } from '../src/engine/planner';
import { DEFAULT_PREFS } from '../src/engine/types';
import { HospitalMatcher, isConfident } from '../src/nlu/hospitals';
import { squash } from '../src/nlu/hangul';
import { busNumber, isEmergency, koreanNumbers, understand } from '../src/nlu/intent';

const m = new HospitalMatcher(read('hospitals.json').hospitals), top = (s: string) => m.search(s)[0]?.hospital.d;
describe('실제 병원 자료로 말 알아듣기', () => {
  it.each([['경북대병원 가고 싶어', '경북대학교병원'], ['경대병원 갈라 카는데', '경북대학교병원'], ['칠곡경대병원 가자', '칠곡경북대학교병원'], ['영남대 병원 가는 길', '영남대학교병원']])('%s → %s', (s, d) => { expect(top(s)).toBe(d); expect(understand(s, m).intent).toBe('go_hospital'); });
  it('동산병원은 두 곳이라 확신하지 않는다', () => { const r = m.search('동산병원'); expect(isConfident(r)).toBe(false); expect(r.slice(0, 2).map(x => x.hospital.d).sort()).toEqual(['계명대학교대구동산병원', '계명대학교동산병원']); });
  it('짧은 대답을 병원으로 오해하지 않는다', () => { for (const [s, i] of [['네', 'yes'], ['아니요', 'no'], ['탔어', 'boarded'], ['다시 말해 줘', 'repeat']] as const) expect(understand(s, m).intent).toBe(i); });
  it('위급한 말은 병원 이름이 섞여도 가장 먼저 처리한다', () => { for (const s of ['119 불러줘', '경북대병원 응급실 가야 돼', '숨이 안 쉬어져', '사람이 쓰러졌어요']) expect(understand(s, m).intent).toBe('emergency'); });
  it('어떤 병원 이름도 위급한 말로 듣지 않는다', () => { const names = (read('hospitals.json').hospitals as { d: string }[]).map(h => h.d); expect(names.length).toBeGreaterThan(4000); expect(names.filter(n => isEmergency(squash(n + ' 가고 싶어')))).toEqual([]); });
  it('엉뚱한 말은 억지로 맞추지 않는다', () => expect(understand('오늘 날씨 어때', m).intent).toBe('unknown'));
  it('우리말 버스 번호', () => { expect(koreanNumbers('육백이십삼번')).toBe('623번'); expect(busNumber('칠이사 다시 일번 언제 와')).toBe('724-1'); expect(busNumber('급행 오번')).toBe('급행5'); });
});
describe('실제 노선 자료', () => {
  let p: Planner; beforeAll(async () => { p = await nodePlanner(); }, 60000);
  const from = [{ name: '범어', lat: 35.8595, lon: 128.6246 }, { name: '반월당', lat: 35.8655, lon: 128.5936 }, { name: '안심', lat: 35.8716, lon: 128.7336 }];
  it('역과 정류장 이름을 찾는다', () => { expect(findPlaces(p.net, '반월당')[0].name).toBe('반월당역'); expect(findPlaces(p.net, '반월당역에서')[0].name).toBe('반월당역'); expect(findPlaces(p.net, 'ㅁㄴㅇㄹ')).toEqual([]); });
  it('역 이름으로 출발하면 어느 역이든 그 역 출입구까지 계단 없이 바로 걸어간다', () => {
    const w = p.net.walk, bad: string[] = [], known = new Set(p.net.t.exits.map(e => e[0])), names = new Set(p.net.t.stations.map(s => s[2]));
    expect([...names].filter(n => !known.has(n)).sort()).toEqual(['대구한의대병원', '부호', '하양']); // 출입구 자료가 없는 역. 계단 피하기에서는 쓰지 않는다
    for (const n of known) { const f = findPlaces(p.net, n)[0], a = w.snap(f.lat, f.lon)!, r = w.reach(a.node, 300, true); if (!p.net.t.exits.some(e => e[0] === n && r.nodes.has(e[4]))) bad.push(`${n} → ${f.name}`); }
    expect(bad).toEqual([]);
  });
  it('모든 열차의 시각이 역 순서대로 흐른다', () => {
    for (const d of [22, 26, 27]) for (const q of p.net.patterns(p.net.service(new Date(2026, 11, d, 10)).key, false).patterns) if (q.kind === 'subway') for (const t of q.trips) {
      let last = -1; q.stops.forEach((_, i) => { if (Number.isNaN(t.arr[i])) return; if (t.arr[i] < last || t.dep[i] < t.arr[i]) throw new Error(`${q.line}호선 ${q.dir} ${t.no} ${p.net.names[q.stops[i]]}`); last = t.dep[i]; });
    }
  });
  it.each(['경북대학교병원', '영남대학교병원', '칠곡경북대학교병원', '계명대학교동산병원'])('%s: 계단 없음, 한도 지킴, 시간 순서', d => {
    const h = hospitals().find(x => x.d === d)!;
    for (const f of from) {
      const r = p.plan(f, { name: d, lat: h.y, lon: h.x }, new Date(2026, 11, 22, 10, 0), DEFAULT_PREFS); if (!r.recommended) { expect(r.message).toBeTruthy(); continue; }
      for (const i of r.all) { expect(i.stairs).toBe(0); expect(i.stepFree).toBe(true); expect(i.walkM).toBeLessThanOrEqual(1500); expect(i.longestWalkM).toBeLessThanOrEqual(1000.5); let t = i.depart; for (const l of i.legs) if (l.kind === 'bus' || l.kind === 'subway') { expect(l.depart).toBeGreaterThanOrEqual(t - 1); expect(l.arrive).toBeGreaterThan(l.depart); t = l.arrive; } }
      expect(r.recommended.walkM).toBeLessThanOrEqual(Math.min(...r.all.filter(i => i !== r.lessWalkSlower).map(i => i.walkM)) + 31); expect(r.fastest!.minutes).toBeLessThanOrEqual(r.recommended.minutes);
    }
  });
});
