import { BOARD_SLACK_S, busDeparture, Network, type Ride } from './network';
import type { AccessInfo, BusOption, Itinerary, Leg, Place, PlanResult, Prefs, StationPoint, StopRef, WalkInfo } from './types';
import { Heap, type Reach } from './walk';

/** 자료 정밀도(정류소·입구 좌표 오차) 안쪽의 도보 차이는 같은 것으로 본다. */
export const WALK_TIE_M = 30;
/** 우월성 판정에서 같은 것으로 보는 도보 차이. 정류소 좌표 정밀도보다 작다. */
const EPS_WALK_M = 10;
const TRANSFER_WALK_M = 450;
const MAX_ROUNDS = 4;
/** m/s. 네트워크의 어떤 이동보다 빠른 직선 속도 → A*와 가지치기의 허용 가능한(admissible) 하한 */
const VMAX = 25;

interface Link { stop: number; meters: number; seconds: number; exit: number; info?: AccessInfo; exit2?: number; info2?: AccessInfo; inside?: boolean }
interface Label { stop: number; arr: number; walk: number; rides: number; parent: Label | null; ride?: Ride; link?: Link }

export class Planner {
  private transferCache = new Map<string, Link[]>();
  constructor(readonly net: Network) {}

  /** 지점 주변의 정류소와 승강장(역은 출입구 동선까지 합산) */
  private around(reach: Reach, snap: number, prefs: Prefs, limit: number): Link[] {
    const best = new Map<number, Link>(), { net } = this;
    const put = (l: Link) => { if (l.meters <= limit) { const o = best.get(l.stop); if (!o || l.seconds < o.seconds) best.set(l.stop, l); } };
    const exits = new Map<number, number>();
    for (const [node, { d }] of reach.nodes) {
      for (const s of net.nodeStops.get(node) ?? []) { const m = snap + d + net.t.stops[s][5]; put({ stop: s, meters: m, seconds: m / prefs.walkSpeed, exit: -1 }); }
      for (const e of net.nodeExits.get(node) ?? []) exits.set(e, snap + d + net.t.exits[e][5]);
    }
    if (!prefs.busOnly) for (const name of new Set([...exits.keys()].map(e => net.t.exits[e][0])))
      for (let k = 0; k < net.t.stations.length; k++) if (net.t.stations[k][2] === name) for (const p of [net.busCount + 2 * k, net.busCount + 2 * k + 1])
        for (const x of net.exitLinks(p, prefs)) {
          const d = exits.get(x.exit);
          if (d !== undefined) put({ stop: p, meters: d + x.meters, seconds: d / prefs.walkSpeed + x.seconds, exit: x.exit, info: x.info });
        }
    return [...best.values()];
  }

  /** 내린 곳에서 다음 승차 장소까지 걷기 */
  private transfers(s: number, prefs: Prefs): Link[] {
    const key = `${s}|${prefs.avoidStairs}|${prefs.busOnly}|${prefs.walkSpeed}`, hit = this.transferCache.get(key);
    if (hit) return hit;
    const { net } = this, best = new Map<number, Link>();
    const put = (l: Link) => { const o = best.get(l.stop); if (!o || l.seconds < o.seconds) best.set(l.stop, l); };
    put({ stop: s, meters: 0, seconds: 0, exit: -1 });
    if (net.isPlatform(s)) {
      for (const x of net.insideTransfers(s, prefs)) put({ stop: x.to, meters: x.meters, seconds: x.seconds, exit: -1, info: x.info, inside: true });
      for (const x of net.exitLinks(s, prefs)) {
        const e = net.t.exits[x.exit];
        for (const l of this.around(net.walk.reach(e[4], TRANSFER_WALK_M, prefs.avoidStairs), e[5], { ...prefs, busOnly: true }, TRANSFER_WALK_M))
          put({ stop: l.stop, meters: l.meters + x.meters, seconds: l.seconds + x.seconds, exit: x.exit, info: x.info });
      }
    } else {
      const b = net.t.stops[s];
      for (const l of this.around(net.walk.reach(b[4], TRANSFER_WALK_M, prefs.avoidStairs), b[5], prefs, TRANSFER_WALK_M + 200))
        if (l.stop !== s) put(net.isPlatform(l.stop) ? { ...l, exit: -1, exit2: l.exit, info2: l.info, info: undefined } : l);
    }
    const out = [...best.values()];
    this.transferCache.set(key, out);
    return out;
  }

  private prepare(from: Place, to: Place, prefs: Prefs, reachM: number) {
    const w = this.net.walk, a = w.snap(from.lat, from.lon), b = w.snap(to.lat, to.lon);
    if (!a || !b) return null;
    const fromReach = w.reach(a.node, reachM, prefs.avoidStairs), toReach = w.reach(b.node, reachM, prefs.avoidStairs);
    return { a, b, fromReach, toReach, access: this.around(fromReach, a.meters, prefs, reachM), egress: new Map(this.around(toReach, b.meters, prefs, reachM).map(l => [l.stop, l])) };
  }

  plan(from: Place, to: Place, when: Date, prefs: Prefs): PlanResult {
    const t0 = performance.now();
    const svc = this.net.service(when);
    const done = (r: Partial<PlanResult> & { status: PlanResult['status']; message: string }, labels = 0): PlanResult => ({
      recommended: null, fastest: null, fewestTransfers: null, lessWalkSlower: null, all: [], day: svc.day, stats: { ms: performance.now() - t0, labels }, ...r });
    const reachM = Math.min(prefs.maxWalkM, prefs.maxContinuousWalkM);
    const ctx = this.prepare(from, to, prefs, reachM);
    if (!ctx) return done({ status: 'none', message: '출발지나 병원 근처에서 걸을 수 있는 길 자료를 찾지 못했어요.' });
    const at = this.net.patterns(svc.key, prefs.busOnly);
    const extra = (prefs.maxExtraMin + 20) * 60;
    const finals: Label[] = [];
    let fastest = Infinity, count = 0;
    const bags = new Map<number, { arr: number; walk: number }[]>();
    const add = (s: number, arr: number, walk: number) => {
      const b = bags.get(s);
      if (!b) { bags.set(s, [{ arr, walk }]); return true; }
      for (const x of b) if (x.arr <= arr && x.walk <= walk + EPS_WALK_M) return false;
      let k = 0; for (const x of b) if (!(arr <= x.arr && walk <= x.walk)) b[k++] = x;
      b.length = k; b.push({ arr, walk }); return true;
    };
    const alive = (l: Label) => bags.get(l.stop)!.some(x => x.arr === l.arr && x.walk === l.walk);
    const finish = (l: Label) => { finals.push(l); fastest = Math.min(fastest, l.arr); };

    const direct = ctx.fromReach.nodes.get(ctx.b.node);
    if (direct) { const m = direct.d + ctx.a.meters + ctx.b.meters; if (m <= reachM) finish({ stop: -1, arr: svc.seconds + m / prefs.walkSpeed, walk: m, rides: 0, parent: null }); }

    // 먼저 가장 빠른 도착 시각을 구해 탐색 범위를 확정한다
    const bound = this.earliest(ctx, svc.seconds, at, prefs).arrive;
    fastest = Math.min(fastest, bound);

    const lower = new Float64Array(this.net.size).fill(-1);
    const remain = (s: number) => lower[s] >= 0 ? lower[s] : (lower[s] = Math.max(0, fastDist(this.net.lat[s], this.net.lon[s], to.lat, to.lon) - reachM) / VMAX);
    let frontier: Label[] = [];
    for (const l of ctx.access) if (add(l.stop, svc.seconds + l.seconds, l.meters)) frontier.push({ stop: l.stop, arr: svc.seconds + l.seconds, walk: l.meters, rides: 0, parent: null, link: l });
    for (let round = 1; round <= MAX_ROUNDS && frontier.length; round++) {
      // 하차: 같은 정류소에서는 (도착, 도보) 우월한 것만 남긴다
      const alight = new Map<number, Label[]>();
      for (const l of frontier) {
        if (!alive(l)) continue;
        for (const r of this.net.rides(at, l.stop, l.arr)) {
          if (r.arrive + remain(r.to) > fastest + extra) continue;
          const bag = alight.get(r.to) ?? []; if (!bag.length) alight.set(r.to, bag);
          if (dominated(bag, r.arrive, l.walk)) continue;
          let k = 0; for (const x of bag) if (!(r.arrive <= x.arr && l.walk <= x.walk)) bag[k++] = x;
          bag.length = k;
          bag.push({ stop: r.to, arr: r.arrive, walk: l.walk, rides: round, parent: l, ride: r }); count++;
        }
      }
      const next: Label[] = [];
      for (const bag of alight.values()) for (const l of bag) {
        const e = ctx.egress.get(l.stop);
        if (e && l.walk + e.meters <= prefs.maxWalkM) finish({ stop: -1, arr: l.arr + e.seconds, walk: l.walk + e.meters, rides: round, parent: l, link: e });
        if (round < MAX_ROUNDS) for (const x of this.transfers(l.stop, prefs)) {
          const walk = l.walk + x.meters, arr = l.arr + x.seconds;
          if (walk > prefs.maxWalkM || x.meters > prefs.maxContinuousWalkM || arr > fastest + extra) continue;
          if (add(x.stop, arr, walk)) next.push({ stop: x.stop, arr, walk, rides: round, parent: l, link: x });
        }
      }
      frontier = next;
    }
    if (!finals.length) return done(this.explain(from, to, when, prefs, at), count);

    const cost = (l: Label) => [Math.round(l.walk / WALK_TIE_M), l.rides, l.arr];
    const by = (f: (l: Label) => number[]) => (a: Label, b: Label) => { const x = f(a), y = f(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
    const limit = Math.min(...finals.map(l => l.arr)) + prefs.maxExtraMin * 60;
    const inside = finals.filter(l => l.arr <= limit);
    const minWalk = Math.min(...inside.map(l => l.walk));
    // 최소 도보와 30m 안쪽 차이는 동률로 보고 환승 → 시간으로 고른다
    const rec = inside.filter(l => l.walk <= minWalk + WALK_TIE_M).sort(by(l => [l.rides, l.arr, l.walk]))[0];
    const fast = [...inside].sort(by(l => [l.arr, l.walk]))[0];
    const few = [...inside].sort(by(l => [l.rides, ...cost(l)]))[0];
    const slow = finals.filter(l => l.arr > limit && l.walk < rec.walk - 100).sort(by(cost))[0];
    const built = new Map<Label, Itinerary>();
    const make = (l: Label | undefined, label: string) => {
      if (!l) return null;
      let it = built.get(l);
      if (!it) built.set(l, it = this.build(l, from, to, ctx, svc.seconds, at, prefs));
      if (!it.labels.includes(label)) it.labels.push(label);
      return it;
    };
    const recommended = make(rec, '걷기 적은 길'), fastestI = make(fast, '가장 빠른 길'), fewI = make(few, '환승 적은 길'), slowI = make(slow, '더 적게 걷는 길');
    return done({ status: 'ok', message: '', recommended, fastest: fastestI, fewestTransfers: fewI, lessWalkSlower: slowI, all: [...built.values()] }, count);
  }

  /** 길이 없는 이유를 실제로 다시 계산해 구분한다. 계단 길은 '있다'는 사실만 확인하고 경로로 내놓지 않는다. */
  private explain(from: Place, to: Place, when: Date, prefs: Prefs, at: ReturnType<Network['patterns']>): { status: PlanResult['status']; message: string } {
    const t = this.net.service(when).seconds;
    const wide: Prefs = { ...prefs, maxWalkM: 4000, maxContinuousWalkM: 2500 };
    const ok = (p: Prefs, sec: number) => { const c = this.prepare(from, to, p, Math.min(p.maxWalkM, p.maxContinuousWalkM)); return !!c && this.earliest(c, sec, at, p).arrive < Infinity; };
    if (prefs.avoidStairs && ok({ ...prefs, avoidStairs: false }, t)) return { status: 'no_step_free', message: '확인된 계단 없는 길을 찾지 못했어요.' };
    if (ok(wide, t)) return { status: 'walk_limit', message: '정해 둔 걷는 거리 안에서는 갈 수 있는 길이 없어요.' };
    if (ok(wide, 9 * 3600)) return { status: 'no_service', message: '지금은 대중교통 운행이 끝났거나 시작 전이에요.' };
    return { status: 'none', message: '이 자료 안에서는 대중교통 길을 찾지 못했어요.' };
  }

  /** 시간 의존 다익스트라(heuristic=false) / A*(true): 가장 이른 도착. 본 탐색의 상한이자 비교 기준. */
  earliest(ctx: { access: Link[]; egress: Map<number, Link>; b?: { node: number } }, start: number, at: ReturnType<Network['patterns']>, prefs: Prefs, heuristic?: Place) {
    const { net } = this, best = new Float64Array(net.size).fill(Infinity), heap = new Heap(), closed = new Uint8Array(net.size);
    const h = heuristic ? (s: number) => fastDist(net.lat[s], net.lon[s], heuristic.lat, heuristic.lon) / VMAX : () => 0;
    let arrive = Infinity, settled = 0;
    for (const l of ctx.access) { const a = start + l.seconds; if (a < best[l.stop]) { best[l.stop] = a; heap.push(a + h(l.stop), l.stop); } }
    while (heap.size) {
      const [f, s] = heap.pop();
      if (f >= arrive) break;
      if (closed[s]) continue;
      closed[s] = 1; settled++;
      for (const r of net.rides(at, s, best[s])) {
        if (r.arrive >= arrive) continue;
        const e = ctx.egress.get(r.to); if (e) arrive = Math.min(arrive, r.arrive + e.seconds);
        for (const x of this.transfers(r.to, prefs)) { const a = r.arrive + x.seconds; if (a < best[x.stop]) { best[x.stop] = a; heap.push(a + h(x.stop), x.stop); } }
      }
    }
    return { arrive, settled };
  }

  /** 알고리즘 비교 실험용 진입점 */
  compare(from: Place, to: Place, when: Date, prefs: Prefs) {
    const svc = this.net.service(when), ctx = this.prepare(from, to, prefs, Math.min(prefs.maxWalkM, prefs.maxContinuousWalkM));
    if (!ctx) return null;
    const at = this.net.patterns(svc.key, prefs.busOnly);
    const time = <T>(f: () => T) => { const a = performance.now(), r = f(); return { ...r, ms: performance.now() - a }; };
    this.earliest(ctx, svc.seconds, at, prefs); // 환승 캐시를 데워 조건을 같게 한다
    return { dijkstra: time(() => this.earliest(ctx, svc.seconds, at, prefs)), astar: time(() => this.earliest(ctx, svc.seconds, at, prefs, to)), raptor: time(() => this.raptor(ctx, svc.seconds, at, prefs)), start: svc.seconds };
  }

  private raptor(ctx: { access: Link[]; egress: Map<number, Link> }, start: number, at: ReturnType<Network['patterns']>, prefs: Prefs) {
    const best = new Float64Array(this.net.size).fill(Infinity); let arrive = Infinity, settled = 0;
    let marked = new Set<number>();
    for (const l of ctx.access) if (start + l.seconds < best[l.stop]) { best[l.stop] = start + l.seconds; marked.add(l.stop); }
    while (marked.size) {
      const on = new Map<number, number>(), next = new Set<number>();
      for (const s of marked) { settled++; for (const r of this.net.rides(at, s, best[s])) if (r.arrive < arrive && r.arrive < (on.get(r.to) ?? Infinity)) on.set(r.to, r.arrive); }
      for (const [s, a] of on) {
        const e = ctx.egress.get(s); if (e) arrive = Math.min(arrive, a + e.seconds);
        for (const x of this.transfers(s, prefs)) if (a + x.seconds < best[x.stop]) { best[x.stop] = a + x.seconds; next.add(x.stop); }
      }
      marked = next;
    }
    return { arrive, settled };
  }

  private ref(s: number): StopRef { return { id: this.net.isPlatform(s) ? `${this.net.stationOf(s).line}-${this.net.names[s]}` : this.net.t.stops[s][0], name: this.net.names[s], lat: this.net.lat[s], lon: this.net.lon[s] }; }
  private point(platform: number, exit: number): StationPoint | undefined {
    if (exit < 0) return undefined;
    const e = this.net.t.exits[exit];
    return { station: e[0], exit: e[1], elevator: e[7], escalator: e[8], tel: this.net.stationOf(platform).tel };
  }

  private build(end: Label, from: Place, to: Place, ctx: NonNullable<ReturnType<Planner['prepare']>>, start: number, at: ReturnType<Network['patterns']>, prefs: Prefs): Itinerary {
    const { net } = this, legs: Leg[] = [], chain: Label[] = [];
    for (let l: Label | null = end; l; l = l.parent) chain.unshift(l);
    const walkLeg = (reach: Reach, node: number, reverse: boolean, snap: number, inside: number): WalkInfo => {
      const w = net.walk.describe(reach, node, reverse); w.snapMeters = snap; w.insideMeters = inside; return w; };
    const label = (s: number, exit: number) => net.isPlatform(s) ? `${net.names[s]}역${exit >= 0 ? ` ${net.t.exits[exit][1]}번 출입구` : ''}` : net.names[s];
    const nodeOf = (s: number, exit: number) => exit >= 0 ? net.t.exits[exit][4] : net.t.stops[s][4];
    const snapOf = (s: number, exit: number) => exit >= 0 ? net.t.exits[exit][5] : net.t.stops[s][5];
    const insideOf = (exit: number) => exit >= 0 ? net.t.exits[exit][6] : 0;
    if (!end.parent) legs.push({ kind: 'walk', from: from.name, to: to.name, seconds: end.arr - start, walk: walkLeg(ctx.fromReach, ctx.b.node, false, ctx.a.meters + ctx.b.meters, 0) });
    else for (const l of chain) {
      if (l.ride) {
        const r = l.ride, p = r.pattern, ready = l.parent!.arr, stops = Array.from(p.stops.slice(r.i, r.j + 1), s => this.ref(s));
        if (p.kind === 'bus') {
          const options = this.sameRide(at, r, ready);
          legs.push({ kind: 'bus', options, from: this.ref(r.from), to: this.ref(r.to), depart: r.depart, arrive: r.arrive, waitSeconds: r.depart - ready, maxWaitSeconds: r.maxWait + BOARD_SLACK_S, stops,
            lastDeparture: Math.min(p.last[r.i], p.last[r.j] - (p.off[r.j] - p.off[r.i])) });
        } else {
          const tr = p.trips[r.train!];
          let lastStop = p.stops.length - 1; while (Number.isNaN(tr.arr[lastStop])) lastStop--;
          const lasts = p.trips.filter(x => !Number.isNaN(x.dep[r.i]) && !Number.isNaN(x.arr[r.j])).map(x => x.dep[r.i]);
          legs.push({ kind: 'subway', line: p.line, dir: p.dir, toward: net.names[p.stops[lastStop]], train: tr.no, from: this.ref(r.from), to: this.ref(r.to), depart: r.depart, arrive: r.arrive, waitSeconds: r.depart - ready, stops, lastDeparture: Math.max(...lasts) });
        }
      } else if (l.link) {
        const x = l.link, prevStop = l.parent?.stop;
        if (prevStop === undefined) { // 출발지 → 첫 승차
          legs.push({ kind: 'walk', from: from.name, to: label(x.stop, x.exit), seconds: x.seconds, walk: walkLeg(ctx.fromReach, nodeOf(x.stop, x.exit), false, ctx.a.meters + snapOf(x.stop, x.exit), insideOf(x.exit)), exitTo: this.point(x.stop, x.exit), access: x.info });
        } else if (l === end) {       // 마지막 하차 → 병원
          legs.push({ kind: 'walk', from: label(x.stop, x.exit), to: to.name, seconds: x.seconds, walk: walkLeg(ctx.toReach, nodeOf(x.stop, x.exit), true, ctx.b.meters + snapOf(x.stop, x.exit), insideOf(x.exit)), exitFrom: this.point(x.stop, x.exit), accessFrom: x.info });
        } else if (x.inside) {
          const st = net.stationOf(x.stop);
          legs.push({ kind: 'transfer', station: st.name, seconds: x.seconds, access: x.info!, toLine: st.line, toward: '', walk: { meters: 0, snapMeters: 0, insideMeters: x.meters, stairs: 0, crossings: 0, unknownSidewalkM: 0, ascentM: 0, maxSlopePct: 0, path: [[net.lat[x.stop], net.lon[x.stop]]] } });
        } else if (x.meters > 0) {
          const e2 = x.exit2 ?? -1, src = nodeOf(prevStop, x.exit);
          const reach = net.walk.reach(src, TRANSFER_WALK_M, prefs.avoidStairs);
          legs.push({ kind: 'walk', from: label(prevStop, x.exit), to: label(x.stop, e2), seconds: x.seconds, walk: walkLeg(reach, nodeOf(x.stop, e2), false, snapOf(prevStop, x.exit) + snapOf(x.stop, e2), insideOf(x.exit) + insideOf(e2)),
            exitFrom: net.isPlatform(prevStop) ? this.point(prevStop, x.exit) : undefined, accessFrom: x.info, exitTo: e2 >= 0 ? this.point(x.stop, e2) : undefined, access: x.info2 });
        }
      }
    }
    const walks = legs.filter((l): l is Extract<Leg, { walk: WalkInfo }> => 'walk' in l);
    const total = (w: WalkInfo) => w.meters + w.snapMeters + w.insideMeters;
    const infos = walks.flatMap(l => l.kind === 'transfer' ? [l.access] : [l.access, l.accessFrom]).filter((x): x is AccessInfo => !!x);
    return {
      legs, depart: start, arrive: end.arr, minutes: Math.ceil((end.arr - start) / 60), walkM: Math.round(end.walk), longestWalkM: Math.round(Math.max(0, ...walks.map(l => total(l.walk)))),
      transfers: Math.max(0, end.rides - 1), stairs: walks.reduce((n, l) => n + l.walk.stairs, 0), stepFree: infos.every(i => i.status !== 'unverified') && walks.every(l => l.walk.stairs === 0),
      elevatorRides: infos.reduce((n, i) => n + i.elevators, 0), labels: [],
    };
  }

  /** 같은 두 정류소를 비슷한 시간에 잇는 다른 노선도 함께 안내한다("623번 또는 724번"). */
  private sameRide(at: ReturnType<Network['patterns']>, r: Ride, ready: number): BusOption[] {
    const out = new Map<string, BusOption>(), base = r.arrive - r.depart;
    const add = (route: string, direction: string, toward: string, h: number) => { if (!out.has(route)) out.set(route, { route, direction, toward, headwayMin: Math.round(h / 60) }); };
    if (r.pattern.kind === 'bus') add(r.pattern.route, r.pattern.direction, r.pattern.toward, Math.max(r.pattern.headway[r.i], r.pattern.headway[r.j]));
    for (const code of at.at[r.from]) {
      const p = at.patterns[Math.floor(code / 1000)], i = code % 1000;
      if (p.kind !== 'bus') continue;
      const j = p.stops.indexOf(r.to, i + 1);
      if (j < 0 || p.off[j] - p.off[i] > base + 300) continue;
      const h = Math.max(p.headway[i], p.headway[j]), h0 = r.pattern.kind === 'bus' ? Math.max(r.pattern.headway[r.i], r.pattern.headway[r.j]) : 0;
      if (h <= 0 || h > Math.max(1800, h0 * 1.5)) continue; // 드문 노선을 '함께 탈 수 있는 버스'로 안내하지 않는다
      if (busDeparture(p, i, j, ready)) add(p.route, p.direction, p.toward, Math.max(p.headway[i], p.headway[j]));
    }
    return [...out.values()].slice(0, 6);
  }
}

function dominated(bag: Label[], arr: number, walk: number) {
  for (let i = 0; i < bag.length; i++) if (bag[i].arr <= arr && bag[i].walk <= walk + EPS_WALK_M) return true;
  return false;
}
function fastDist(a: number, b: number, c: number, d: number) { const y = (a - c) * 110900, x = (b - d) * 90200; return Math.sqrt(x * x + y * y) * 0.99; }
