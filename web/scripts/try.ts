import { DEFAULT_PREFS } from '../src/engine/types';
import { hospitals, nodePlanner } from './node-planner';
const t0 = performance.now(), p = await nodePlanner(); console.log('load ms', Math.round(performance.now() - t0));
const H = hospitals(), f = (n: string) => { const h = H.find(h => h.n === n)!; return { name: h.d, lat: h.y, lon: h.x }; };
const hhmm = (s: number) => `${String(Math.floor(s / 3600) % 24).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`;
const O = [{ name: '안심역 근처', lat: 35.8712, lon: 128.7335 }, { name: '칠곡 운암역 근처', lat: 35.9322, lon: 128.5480 }, { name: '상인동', lat: 35.8190, lon: 128.5375 }];
for (const [o, h] of [[O[0], '경북대학교병원'], [O[1], '계명대학교동산병원'], [O[2], '칠곡경북대학교병원'], [O[1], '영남대학교병원']] as const) {
  const r = p.plan(o, f(h), new Date('2026-12-23T09:30:00'), DEFAULT_PREFS);
  console.log(`\n## ${o.name} → ${h}: ${r.status} ${r.message} ${Math.round(r.stats.ms)}ms labels ${r.stats.labels}`);
  for (const it of r.all) {
    console.log(` [${it.labels}] ${it.minutes}분 도보 ${it.walkM}m(최장 ${it.longestWalkM}) 환승 ${it.transfers} 무계단 ${it.stepFree} 엘베 ${it.elevatorRides}`);
    for (const l of it.legs) console.log('   ', l.kind === 'bus' ? `버스 ${l.options.map(o => o.route + '(' + o.headwayMin + '분)').join('/')} ${l.from.name}→${l.to.name} ${hhmm(l.depart)}-${hhmm(l.arrive)} ${l.stops.length - 1}정류장` : l.kind === 'subway' ? `${l.line}호선 ${l.toward}행 ${l.from.name}→${l.to.name} ${hhmm(l.depart)}-${hhmm(l.arrive)}` : l.kind === 'walk' ? `걷기 ${l.from}→${l.to} ${Math.round(l.walk.meters + l.walk.snapMeters + l.walk.insideMeters)}m 횡단${l.walk.crossings} 경사${l.walk.maxSlopePct.toFixed(1)}%` : `환승 ${l.station} ${l.toLine}호선 ${l.access.status}`);
  }
}
