import { createPlanner } from './engine/load';
import type { Planner } from './engine/planner';
import type { Place, PlanResult, Prefs, TransitData } from './engine/types';
import { departuresAt, findPlaces, nearbyStops } from './engine/board';

export type Req = { id: number } & (
  | { type: 'plan'; from: Place; to: Place; when: number; prefs: Prefs }
  | { type: 'near'; lat: number; lon: number; limit: number }
  | { type: 'places'; q: string }
  | { type: 'departures'; stopId: string; when: number });

let ready: Promise<Planner>;
const base = new URL('../data/', self.location.href); // 빌드 후 assets/ 기준. 개발 서버에서는 init으로 덮어쓴다
self.onmessage = async (e: MessageEvent<Req | { type: 'init'; base: string }>) => {
  const m = e.data;
  if (m.type === 'init') {
    ready = (async () => {
      const root = m.base || base.href;
      const [t, w] = await Promise.all([fetch(root + 'transit.json'), fetch(root + 'walk.bin')]);
      if (!t.ok || !w.ok) throw new Error('교통 자료를 내려받지 못했습니다');
      return createPlanner(await t.json() as TransitData, await w.arrayBuffer());
    })();
    ready.then(p => self.postMessage({ type: 'ready', routes: [...new Set(p.net.t.groups.map(g => g.r))] }), err => self.postMessage({ type: 'failed', error: String(err) }));
    return;
  }
  try {
    const p = await ready;
    const out: PlanResult | unknown = m.type === 'plan' ? p.plan(m.from, m.to, new Date(m.when), m.prefs) : m.type === 'near' ? nearbyStops(p.net, m.lat, m.lon, m.limit) : m.type === 'places' ? findPlaces(p.net, m.q) : departuresAt(p.net, m.stopId, new Date(m.when));
    self.postMessage({ type: 'result', id: m.id, out });
  } catch (err) { self.postMessage({ type: 'result', id: m.id, error: String(err) }); }
};
