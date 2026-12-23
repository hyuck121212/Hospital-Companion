import type { WalkInfo } from './types';

export const FLAG = { STEPS: 1, CROSS: 2, ROAD: 4, PED: 8, UNPAVED: 16, NOWHEEL: 32, BIG: 64, INDOOR: 128 } as const;

/** 최소 힙(값: number 키, 정수 항목) */
export class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, val: number) {
    const { k, v } = this;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop(): [number, number] {
    const { k, v } = this;
    const out: [number, number] = [k[0], v[0]];
    const key = k.pop()!, val = v.pop()!;
    const n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= key) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = key; v[i] = val;
    }
    return out;
  }
}

export interface Reach { nodes: Map<number, { d: number; prev: number; edge: number }>; source: number }

export class WalkGraph {
  n: number; m: number;
  lon: Float64Array; lat: Float64Array; elev: Float32Array;
  a: Uint32Array; b: Uint32Array; len: Float32Array; flags: Uint8Array; stepfree: Uint8Array;
  private head: Uint32Array; private adj: Uint32Array;
  private grid = new Map<number, number[]>();

  constructor(buf: ArrayBuffer) {
    const dv = new DataView(buf);
    if (String.fromCharCode(...new Uint8Array(buf, 0, 4)) !== 'HCW1') throw new Error('보행 자료 형식이 다릅니다');
    const n = this.n = dv.getUint32(4, true), m = this.m = dv.getUint32(8, true);
    let o = 12;
    const take = <T>(C: new (b: ArrayBuffer) => T, bytes: number) => { const x = new C(buf.slice(o, o + bytes)); o += bytes; return x; };
    this.lon = Float64Array.from(take(Uint32Array, 4 * n), v => 128 + v / 1e6);
    this.lat = Float64Array.from(take(Uint32Array, 4 * n), v => 35 + v / 1e6);
    this.a = take(Uint32Array, 4 * m); this.b = take(Uint32Array, 4 * m);
    this.elev = Float32Array.from(take(Int16Array, 2 * n), v => v / 10);
    this.len = Float32Array.from(take(Uint16Array, 2 * m), v => v / 10);
    this.flags = take(Uint8Array, m); this.stepfree = take(Uint8Array, n);
    this.head = new Uint32Array(n + 1);
    for (let i = 0; i < m; i++) { this.head[this.a[i] + 1]++; this.head[this.b[i] + 1]++; }
    for (let i = 0; i < n; i++) this.head[i + 1] += this.head[i];
    this.adj = new Uint32Array(2 * m);
    const pos = this.head.slice();
    for (let i = 0; i < m; i++) { this.adj[pos[this.a[i]]++] = i; this.adj[pos[this.b[i]]++] = i; }
    for (let i = 0; i < n; i++) if (this.stepfree[i]) {
      const c = this.cell(this.lon[i], this.lat[i]);
      const g = this.grid.get(c); if (g) g.push(i); else this.grid.set(c, [i]);
    }
  }
  private cell(lon: number, lat: number, dx = 0, dy = 0) { return (Math.floor(lon * 400) + dx) * 100000 + Math.floor(lat * 400) + dy; }

  /** 가장 가까운(계단 없이 이어진) 보행 노드. 너무 멀면 null */
  snap(lat: number, lon: number, maxM = 400): { node: number; meters: number } | null {
    let best = -1, bd = maxM;
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++)
      for (const i of this.grid.get(this.cell(lon, lat, dx, dy)) ?? []) {
        const d = haversine(lat, lon, this.lat[i], this.lon[i]);
        if (d < bd) { bd = d; best = i; }
      }
    return best < 0 ? null : { node: best, meters: bd };
  }

  /** 거리 기준 다익스트라. avoidStairs면 계단·휠체어 불가 표기 구간을 아예 쓰지 않는다. */
  reach(source: number, maxM: number, avoidStairs: boolean, goal = -1): Reach {
    const nodes: Reach['nodes'] = new Map([[source, { d: 0, prev: -1, edge: -1 }]]);
    const heap = new Heap(); heap.push(0, source);
    const done = new Set<number>();
    while (heap.size) {
      const [d, u] = heap.pop();
      if (done.has(u)) continue;
      done.add(u);
      if (u === goal) break;
      for (let i = this.head[u]; i < this.head[u + 1]; i++) {
        const e = this.adj[i];
        if (avoidStairs && this.flags[e] & (FLAG.STEPS | FLAG.NOWHEEL)) continue;
        const v = this.a[e] === u ? this.b[e] : this.a[e];
        const nd = d + this.len[e];
        if (nd > maxM) continue;
        const old = nodes.get(v);
        if (!old || nd < old.d) { nodes.set(v, { d: nd, prev: u, edge: e }); heap.push(nd, v); }
      }
    }
    return { nodes, source };
  }

  /** source→target 도보 정보. reverse면 target→source 방향(하차 후 걷기)으로 뒤집는다. */
  describe(r: Reach, target: number, reverse = false): WalkInfo {
    const seq: number[] = [], edges: number[] = [];
    for (let u = target; u !== -1;) { const x = r.nodes.get(u)!; seq.push(u); if (x.edge >= 0) edges.push(x.edge); u = x.prev; }
    if (!reverse) { seq.reverse(); edges.reverse(); }
    let meters = 0, stairs = 0, crossings = 0, unknown = 0, ascent = 0, maxSlope = 0, runLen = 0, runStart = this.elev[seq[0]], prevCross = false;
    edges.forEach((e, i) => {
      const L = this.len[e], f = this.flags[e];
      meters += L;
      if (f & FLAG.STEPS) stairs++;
      const cross = !!(f & FLAG.CROSS); if (cross && !prevCross) crossings++; prevCross = cross;
      if (f & FLAG.ROAD) unknown += L;
      runLen += L;
      if (runLen >= 60 || i === edges.length - 1) {
        const rise = this.elev[seq[i + 1]] - runStart;
        if (rise > 0) ascent += rise;
        if (runLen >= 60) maxSlope = Math.max(maxSlope, rise / runLen * 100);
        runLen = 0; runStart = this.elev[seq[i + 1]];
      }
    });
    return { meters, snapMeters: 0, insideMeters: 0, stairs, crossings, unknownSidewalkM: unknown, ascentM: ascent, maxSlopePct: maxSlope,
      path: seq.map(i => [this.lat[i], this.lon[i]]) };
  }
}

export function haversine(la1: number, lo1: number, la2: number, lo2: number) {
  const r = Math.PI / 180, x = (lo2 - lo1) * r * Math.cos((la1 + la2) / 2 * r), y = (la2 - la1) * r;
  return Math.hypot(x, y) * 6371008.8;
}
