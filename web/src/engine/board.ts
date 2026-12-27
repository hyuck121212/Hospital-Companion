import type { Network } from './network';
import { haversine } from './walk';
import { fuzzyFind, jamo, squash } from '../nlu/hangul';
import type { Place } from './types';

export interface NearStop { id: string; name: string; meters: number; lat: number; lon: number }
export function nearbyStops(net: Network, lat: number, lon: number, limit: number): NearStop[] {
  return net.t.stops.map(s => ({ id: s[0], name: s[1], lat: s[2], lon: s[3], meters: haversine(lat, lon, s[2], s[3]) })).sort((a, b) => a.meters - b.meters).slice(0, limit);
}
export interface Board { route: string; toward: string; first: number; last: number; headwayMin: number; running: boolean }
/** 정류소의 시간표 기반 운행 정보. 실시간 도착이 아니다. */
export function departuresAt(net: Network, stopId: string, when: Date): Board[] {
  const svc = net.service(when), at = net.patterns(svc.key, true), s = net.t.stops.findIndex(x => x[0] === stopId), out = new Map<string, Board>();
  if (s < 0) return [];
  for (const code of at.at[s]) {
    const p = at.patterns[Math.floor(code / 1000)], i = code % 1000;
    if (p.kind !== 'bus' || i === p.stops.length - 1 || out.has(p.route)) continue;
    out.set(p.route, { route: p.route, toward: p.toward, first: p.first[i], last: p.last[i], headwayMin: Math.round(p.headway[i] / 60), running: svc.seconds >= p.first[i] - 600 && svc.seconds <= p.last[i] });
  }
  return [...out.values()].sort((a, b) => Number(b.running) - Number(a.running) || a.headwayMin - b.headwayMin);
}

/** 출발 장소를 이름으로 찾기: 지하철역 → 버스 정류소. 같은 이름의 정류소는 하나로 묶는다. */
export function findPlaces(net: Network, q: string, limit = 6): Place[] {
  const flat = squash(q).replace(/(에서|이에요|예요|입니다|정류장|정류소|근처|앞)+$/, ''), hay = jamo(flat); if (flat.length < 2) return [];
  const best = new Map<string, Place & { score: number }>();
  const add = (label: string, raw: string, lat: number, lon: number, bonus: number) => {
    const key = squash(raw); if (key.length < 2) return;
    const score = (key === flat ? 1.1 : key.startsWith(flat) ? 1 - (key.length - flat.length) * 0.01 : key.includes(flat) ? 0.9 : flat.length >= 3 ? 1 - fuzzyFind(jamo(key), hay).dist - 0.05 : 0) + bonus;
    if (score > 0.76 && score > (best.get(label)?.score ?? 0)) best.set(label, { name: label, lat, lon, score });
  };
  // 역은 한가운데가 아니라 출입구에서 출발한다. 한가운데 좌표는 선로 건너편 길에 붙어 멀리 돌아가는 역이 있다(문양역). 엘리베이터 있는 출입구를 먼저 쓴다.
  const door = new Map<string, Network['t']['exits'][number]>(); for (const e of net.t.exits) { const o = door.get(e[0]); if (!o || (e[7] !== o[7] ? e[7] : e[5] < o[5])) door.set(e[0], e); }
  for (const s of net.t.stations) { const n = s[2].replace(/역$/, ''), e = door.get(s[2]), lat = e?.[2] ?? s[4], lon = e?.[3] ?? s[5]; add(`${n}역`, n + '역', lat, lon, 0.05); add(`${n}역`, n, lat, lon, 0.05); }
  for (const s of net.t.stops) add(`${s[1]} 정류장`, s[1], s[2], s[3], 0);
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit).map(({ name, lat, lon }) => ({ name, lat, lon }));
}
