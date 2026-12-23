import { haversine } from '../engine/walk';
export interface Fix { lat: number; lon: number; acc: number; t: number }

export function distToPath(f: { lat: number; lon: number }, path: [number, number][]): number {
  if (!path.length) return Infinity;
  const kx = 111320 * Math.cos(f.lat * Math.PI / 180), ky = 110950;
  let best = Infinity;
  for (let i = 0; i < path.length; i++) {
    const ax = (path[i][1] - f.lon) * kx, ay = (path[i][0] - f.lat) * ky, q = path[Math.min(i + 1, path.length - 1)], bx = (q[1] - f.lon) * kx, by = (q[0] - f.lat) * ky;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, u = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(ax + u * dx, ay + u * dy));
  }
  return best;
}

/** 이탈 판정: 오차를 뺀 거리가 60m를 넘는 상태가 20초 이상, 3번 이상 이어질 때만. 한 번 튄 GPS로 놀라게 하지 않는다. */
export class OffRoute {
  private bad: Fix[] = [];
  update(f: Fix, path: [number, number][]): 'ok' | 'uncertain' | 'off' {
    if (f.acc > 80) return 'uncertain';
    if (distToPath(f, path) - f.acc <= 60) { this.bad = []; return 'ok'; }
    this.bad.push(f);
    return this.bad.length >= 3 && f.t - this.bad[0].t >= 20000 ? 'off' : 'uncertain';
  }
  reset() { this.bad = []; }
}
/** 타고 가는 동안 남은 정류장 수. 정류장 근처(150m+오차)일 때만 갱신하고 뒤로 돌아가지 않는다. */
export function remainingStops(f: Fix, stops: { lat: number; lon: number }[], passed: number): { passed: number; known: boolean } {
  if (f.acc > 100) return { passed, known: false };
  let best = -1, bd = 150 + f.acc;
  for (let i = passed; i < Math.min(stops.length, passed + 6); i++) { const d = haversine(f.lat, f.lon, stops[i].lat, stops[i].lon); if (d < bd) { bd = d; best = i; } }
  return best >= 0 ? { passed: Math.max(passed, best), known: true } : { passed, known: false };
}
