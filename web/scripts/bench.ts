/** 알고리즘 비교: 같은 네트워크·같은 질의에서 다익스트라, A-star, RAPTOR의 최적성 일치와 시간, 추천 옵션 차이를 잰다.
 *  npx tsx scripts/bench.ts [조각번호] [조각수] [질의수] → data/eval/bench_{i}.json */
import { mkdirSync, writeFileSync } from 'node:fs';
import { DEFAULT_PREFS, type Itinerary } from '../src/engine/types';
import { hospitals, nodePlanner } from './node-planner';
const [part, parts, total] = [Number(process.argv[2] ?? 0), Number(process.argv[3] ?? 1), Number(process.argv[4] ?? 60)];
let seed = 20261223; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const p = await nodePlanner(), H = hospitals().filter(h => ['상급종합', '종합병원', '병원', '요양병원', '의원'].includes(h.t));
const big = H.filter(h => h.t === '상급종합' || h.t === '종합병원'), stops = p.net.t.stops.filter(s => s[2] > 35.75 && s[2] < 35.98 && s[3] > 128.45 && s[3] < 128.76);
const times = ['2026-12-23T07:10', '2026-12-23T09:30', '2026-12-23T14:00', '2026-12-23T21:40', '2026-12-26T10:00', '2026-12-27T10:00', '2026-12-25T13:00'];
const rows = [];
for (let q = 0; q < total; q++) {
  const s = stops[Math.floor(rnd() * stops.length)], h = (q % 2 ? H : big)[Math.floor(rnd() * (q % 2 ? H : big).length)], when = times[q % times.length];
  const from = { name: s[1], lat: s[2] + (rnd() - 0.5) * 0.004, lon: s[3] + (rnd() - 0.5) * 0.004 }, to = { name: h.d, lat: h.y, lon: h.x };
  if (q % parts !== part) continue;
  const c = p.compare(from, to, new Date(when), DEFAULT_PREFS);
  const r = p.plan(from, to, new Date(when), DEFAULT_PREFS);
  const pick = (i: Itinerary | null) => i && { min: i.minutes, walk: i.walkM, longest: i.longestWalkM, transfers: i.transfers, stepFree: i.stepFree, stairs: i.stairs, subway: i.legs.some(l => l.kind === 'subway') };
  rows.push({ q, from: s[1], to: h.d, when, status: r.status, ms: r.stats.ms, labels: r.stats.labels, walk: pick(r.recommended), fast: pick(r.fastest), few: pick(r.fewestTransfers), slow: pick(r.lessWalkSlower),
    dijkstra: c && { arr: c.dijkstra.arrive, ms: c.dijkstra.ms, n: c.dijkstra.settled }, astar: c && { arr: c.astar.arrive, ms: c.astar.ms, n: c.astar.settled }, raptor: c && { arr: c.raptor.arrive, ms: c.raptor.ms, n: c.raptor.settled }, start: c?.start });
}
mkdirSync(new URL('../../data/eval/', import.meta.url), { recursive: true });
writeFileSync(new URL(`../../data/eval/bench_${part}.json`, import.meta.url), JSON.stringify(rows));
console.log(part, rows.length, 'ok', rows.filter(r => r.status === 'ok').length);
