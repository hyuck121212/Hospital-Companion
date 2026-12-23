import type { AccessInfo, Day, Dir, Prefs, TransitData } from './types';
import { WalkGraph } from './walk';

/** 엘리베이터 한 번 이용에 더하는 시간(초). 실측값이 아닌 계획용 가정. */
export const ELEVATOR_S = 60;
/** 승차 전 여유(초) */
export const BOARD_SLACK_S = 60;
/** 환승역 안 이동 거리 가정(m): 공식 길이 자료가 없어 추정으로 표시한다. */
export const TRANSFER_INSIDE_M = 180;

export interface BusPattern { kind: 'bus'; route: string; direction: string; toward: string; stops: Int32Array; off: Float64Array; first: Float64Array; last: Float64Array; trips: Float64Array; headway: Float64Array }
export interface SubwayPattern { kind: 'subway'; line: number; dir: Dir; stops: Int32Array; trips: { no: string; arr: Float64Array; dep: Float64Array }[] }
export type Pattern = BusPattern | SubwayPattern;
export interface Ride { to: number; depart: number; arrive: number; maxWait: number; pattern: Pattern; from: number; i: number; j: number; train?: number }

export class Network {
  readonly busCount: number;
  readonly size: number;
  readonly names: string[] = []; readonly lat: number[] = []; readonly lon: number[] = [];
  readonly exitsOf = new Map<string, number[]>();
  readonly nodeStops = new Map<number, number[]>();
  readonly nodeExits = new Map<number, number[]>();
  private access = new Map<string, AccessInfo & { n: number }>();
  private transfer = new Map<string, AccessInfo>();
  private stationIndex = new Map<string, number>();
  private dayCache = new Map<string, { patterns: Pattern[]; at: number[][] }>();

  constructor(readonly t: TransitData, readonly walk: WalkGraph) {
    this.busCount = t.stops.length;
    this.size = this.busCount + 2 * t.stations.length;
    t.stops.forEach((s, i) => {
      this.names.push(s[1]); this.lat.push(s[2]); this.lon.push(s[3]);
      push(this.nodeStops, s[4], i);
    });
    t.stations.forEach((s, i) => {
      this.stationIndex.set(s[0], i);
      for (let d = 0; d < 2; d++) { this.names.push(s[2]); this.lat.push(s[4]); this.lon.push(s[5]); }
    });
    t.exits.forEach((e, i) => { push(this.exitsOf, e[0], i); push(this.nodeExits, e[4], i); });
    for (const a of t.access) if (a.e) this.access.set(`${a.l}|${a.s}|${a.d}|${a.e}`, { status: a.v, steps: a.w, doors: a.o, elevators: a.n, n: a.n });
    for (const x of t.transfers) this.transfer.set(`${x[0]}|${x[1]}|${x[2]}|${x[3]}|${x[4]}`, { status: x[5] as AccessInfo['status'], steps: x[7], doors: [], elevators: x[7].filter(s => /\(B?\dF?\)|층/.test(s) && !s.startsWith('환승 통로와')).length });
  }

  platform(line: number, station: string, dir: Dir) { return this.busCount + 2 * this.stationIndex.get(`${line}-${station}`)! + (dir === 'down' ? 1 : 0); }
  isPlatform(s: number) { return s >= this.busCount; }
  stationOf(s: number) { const k = s - this.busCount, st = this.t.stations[k >> 1]; return { line: st[1], name: st[2], tel: st[3], dir: (k & 1 ? 'down' : 'up') as Dir }; }
  accessInfo(line: number, station: string, dir: Dir, exit: string) { return this.access.get(`${line}|${station}|${dir}|${exit}`); }

  /** 역 출입구 ↔ 승강장. 무계단 모드에서는 공식 자료로 확인된 동선만 돌려준다. */
  exitLinks(platform: number, prefs: Prefs): { exit: number; meters: number; seconds: number; info: AccessInfo }[] {
    const { line, name, dir } = this.stationOf(platform);
    const out = [];
    for (const i of this.exitsOf.get(name) ?? []) {
      const e = this.t.exits[i], info = this.access.get(`${line}|${name}|${dir}|${e[1]}`);
      if (info && info.status !== 'unverified') out.push({ exit: i, meters: e[6], seconds: e[6] / prefs.walkSpeed + info.elevators * ELEVATOR_S, info });
      else if (!prefs.avoidStairs) out.push({ exit: i, meters: e[6], seconds: e[6] / prefs.walkSpeed + 60, info: { status: 'unverified' as const, steps: [], doors: [], elevators: 0 } });
    }
    return out;
  }

  /** 같은 역 다른 호선으로 갈아타기 */
  insideTransfers(platform: number, prefs: Prefs): { to: number; meters: number; seconds: number; info: AccessInfo }[] {
    const { line, name, dir } = this.stationOf(platform);
    const out = [];
    for (let l = 1; l <= 3; l++) {
      if (l === line || !this.stationIndex.has(`${l}-${name}`)) continue;
      for (const d of ['up', 'down'] as Dir[]) {
        const info = this.transfer.get(`${name}|${line}|${dir}|${l}|${d}`);
        if (!info || (prefs.avoidStairs && info.status === 'unverified')) continue;
        out.push({ to: this.platform(l, name, d), meters: TRANSFER_INSIDE_M, seconds: TRANSFER_INSIDE_M / prefs.walkSpeed + info.elevators * ELEVATOR_S, info });
      }
    }
    return out;
  }

  /** 날짜 → 운행 유형. 새벽 3시 전은 전날 운행으로 본다. */
  service(date: Date): { day: Day; key: string; seconds: number; label: string } {
    const d = new Date(date);
    let s = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
    if (d.getHours() < 3) { d.setDate(d.getDate() - 1); s += 86400; }
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const hol = this.t.holidays[iso];
    const day: Day = hol || d.getDay() === 0 ? 'holiday' : d.getDay() === 6 ? 'saturday' : 'weekday';
    const odd = day === 'saturday' && Math.ceil(d.getDate() / 7) % 2 === 1;
    return { day, key: day + (odd ? '_135' : ''), seconds: s, label: hol ?? { weekday: '평일', saturday: '토요일', holiday: '일요일' }[day] };
  }

  patterns(key: string, busOnly: boolean) {
    const k = key + busOnly, hit = this.dayCache.get(k);
    if (hit) return hit;
    const day = key.split('_')[0] as Day, patterns: Pattern[] = [];
    const byRoute = new Map<string, Map<string, (typeof this.t.groups)[number]>>();
    for (const g of this.t.groups) {
      const r = g.r + '|' + g.d; if (!byRoute.has(r)) byRoute.set(r, new Map());
      byRoute.get(r)!.set(g.day, g);
    }
    for (const m of byRoute.values()) {
      const pick = [m.get('all'), day === 'saturday' ? m.get('saturday') ?? (m.has('saturday_135') ? undefined : m.get('weekday')) : m.get(day)];
      if (key === 'saturday_135') pick.push(m.get('saturday_135'));
      for (const g of pick) if (g) for (const p of g.p) {
        const n = p.length, x = { stops: new Int32Array(n), off: new Float64Array(n), first: new Float64Array(n), last: new Float64Array(n), trips: new Float64Array(n), headway: new Float64Array(n) };
        p.forEach(([local, off], i) => { const s = g.s[local]; x.stops[i] = s[0]; x.off[i] = off * 60; x.first[i] = s[1] * 60; x.last[i] = s[2] * 60; x.trips[i] = s[3]; x.headway[i] = s[4] * 60; });
        patterns.push({ kind: 'bus', route: g.r, direction: g.d, toward: this.names[x.stops[n - 1]], ...x });
      }
    }
    if (!busOnly) for (const line of [1, 2, 3]) for (const dir of ['up', 'down'] as Dir[]) {
      const order = this.t.stations.map((s, i) => [s, i] as const).filter(([s]) => s[1] === line).map(([, i]) => i);
      if (dir === 'up') order.reverse();
      const pos = new Map(order.map((s, i) => [s, i]));
      const trips = this.t.trips.filter(x => x[0] === line && x[1] === dir && x[2] === day).map(x => {
        const arr = new Float64Array(order.length).fill(NaN), dep = new Float64Array(order.length).fill(NaN);
        for (const [s, a, d] of x[4]) { arr[pos.get(s)!] = a; dep[pos.get(s)!] = d; }
        return { no: x[3], arr, dep };
      });
      const mid = (t: { dep: Float64Array }) => t.dep.find(v => !Number.isNaN(v))! - Array.from(t.dep).findIndex(v => !Number.isNaN(v)) * 110;
      trips.sort((a, b) => mid(a) - mid(b));
      patterns.push({ kind: 'subway', line, dir, stops: Int32Array.from(order, s => this.busCount + 2 * s + (dir === 'down' ? 1 : 0)), trips });
    }
    const at: number[][] = Array.from({ length: this.size }, () => []);
    patterns.forEach((p, pi) => p.stops.forEach((s, i) => at[s].push(pi * 1000 + i)));
    const out = { patterns, at };
    this.dayCache.set(k, out);
    return out;
  }

  /** 승강장/정류소 s에서 시각 t 이후 탈 수 있는 모든 승차(중간 하차 포함) */
  *rides(at: { patterns: Pattern[]; at: number[][] }, s: number, t: number): Generator<Ride> {
    for (const code of at.at[s]) {
      const p = at.patterns[Math.floor(code / 1000)], i = code % 1000;
      if (p.kind === 'bus') {
        for (let j = i + 1; j < p.stops.length; j++) {
          const b = busDeparture(p, i, j, t + BOARD_SLACK_S);
          if (b) yield { to: p.stops[j], depart: b.depart, arrive: b.depart + p.off[j] - p.off[i], maxWait: b.maxWait, pattern: p, from: s, i, j };
        }
      } else {
        let reached = i;  // 짧은 구간만 운행하는 열차 다음에는 더 멀리 가는 열차를 찾는다
        for (let k = 0; k < p.trips.length && reached < p.stops.length - 1; k++) {
          const tr = p.trips[k];
          if (!(tr.dep[i] >= t + BOARD_SLACK_S)) continue;
          for (let j = reached + 1; j < p.stops.length && !Number.isNaN(tr.arr[j]); j++) {
            yield { to: p.stops[j], depart: tr.dep[i], arrive: tr.arr[j], maxWait: tr.dep[i] - t, pattern: p, from: s, i, j, train: k };
            reached = j;
          }
        }
      }
    }
  }
}

/** 배차 기반 버스: i에서 타서 j까지 가는 차. 두 정류소의 운행 횟수·배차 중 불리한 값을 쓴다(중간 회차·분리 노선 대비). */
export function busDeparture(p: BusPattern, i: number, j: number, t: number): { depart: number; maxWait: number } | null {
  const ride = p.off[j] - p.off[i];
  const first = Math.max(p.first[i], p.first[j] - ride), last = Math.min(p.last[i], p.last[j] - ride);
  if (first > last || t > last) return null;
  if (t <= first) return { depart: first, maxWait: first - t };
  const trips = Math.min(p.trips[i], p.trips[j]);
  const h = Math.max(p.headway[i], p.headway[j]);
  if (trips <= 2 || h <= 0) return { depart: last, maxWait: last - t };
  return { depart: Math.min(t + h / 2, last), maxWait: Math.min(h, last - t) };
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V) { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); }
