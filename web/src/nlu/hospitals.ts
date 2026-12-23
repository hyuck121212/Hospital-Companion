import { fuzzyFind, jamo, squash } from './hangul';

export interface Hospital {
  id: string; n: string; d: string; t: string; g: string; o: string; a: string; p: string | null; w: string | null; y: number; x: number; k: number; s: number; c: number; q: number[];
  h: { week: Record<string, [string, string]>; lunch: string | null; reception: string | null; reception_sat: string | null; sunday: string | null; holiday: string | null; place: string | null } | null; l: string[];
}
export interface Match { hospital: Hospital; score: number; heard: string; span: [number, number] }

const GENERIC = /(종합병원|요양병원|한방병원|치과병원|병원|치과의원|한의원|의원|보건소)$/;
/** 병원 이름이 아니라 진료과·일반어만으로 이뤄진 이름은 부분 일치에서 제외 */
const PLAIN = /^(내과|외과|정형외과|안과|치과|한의원|피부과|신경과|이비인후과|병원|의원)+$/;
const rank: Record<string, number> = { 상급종합: 0.05, 종합병원: 0.04, 병원: 0.015, 보건소: 0.01 };

interface Key { h: Hospital; text: string; j: string; grams: Set<string>; alias: boolean; weight: number }

export class HospitalMatcher {
  private keys: Key[] = [];
  constructor(readonly hospitals: Hospital[]) {
    for (const h of hospitals) {
      const seen = new Set<string>();
      const add = (name: string, alias: boolean, penalty = 0) => {
        const text = squash(name.replace(/\(.*?\)/g, ''));
        if (text.length < 2 || seen.has(text) || PLAIN.test(text)) return;
        seen.add(text);
        const j = jamo(text);
        this.keys.push({ h, text, j, grams: grams(j), alias, weight: (rank[h.t] ?? 0) - penalty });
      };
      add(h.d, false); add(h.n, false);
      for (const a of h.l) add(a, true);
      const core = squash(h.d).replace(GENERIC, '');
      if (core.length >= 3) add(core, true, 0.06); // '병원'을 빼고 부르는 경우
    }
  }

  /** 문장 속 병원 이름 후보. 확신이 없으면 여러 개를 돌려주고 화면에서 고르게 한다. */
  search(text: string, limit = 5): Match[] {
    const flat = squash(text), hay = jamo(flat), hg = grams(hay), best = new Map<string, Match>();
    const pos = positions(flat);
    for (const k of this.keys) {
      let common = 0; for (const g of k.grams) if (hg.has(g)) common++;
      if (common / k.grams.size < 0.34) continue;
      const f = fuzzyFind(k.j, hay), score = 1 - f.dist + k.weight + Math.min(0.06, k.text.length * 0.006);
      const old = best.get(k.h.id);
      if (!old || score > old.score) best.set(k.h.id, { hospital: k.h, score, heard: k.text, span: [pos.at(f.start), pos.to(f.end)] });
    }
    const all = [...best.values()].sort((a, b) => b.score - a.score), top = all[0];
    // '칠곡경대병원' 안의 '경대병원'처럼 더 긴 정확한 이름에 포함된 후보는 뒤로 미룬다
    if (top) for (const m of all) if (m !== top && top.score > 1 && m.span[0] >= top.span[0] && m.span[1] <= top.span[1] && m.span[1] - m.span[0] < top.span[1] - top.span[0]) m.score -= 0.12;
    return all.filter(m => m.score > 0.66).sort((a, b) => b.score - a.score).slice(0, limit);
  }
}
/** 1등이 충분히 높고 2등과 벌어졌을 때만 한 곳으로 좁힌다. 그래도 화면에서 주소를 확인받는다. */
export const isConfident = (m: Match[]) => m.length > 0 && m[0].score >= 0.86 && (m.length === 1 || m[0].score - m[1].score >= 0.05);

function grams(j: string) { const s = new Set<string>(); for (let i = 0; i < j.length - 1; i++) s.add(j.slice(i, i + 2)); return s; }
/** 자모 위치 → 음절 위치 */
function positions(flat: string) {
  const starts: number[] = []; let n = 0;
  for (const ch of flat) { starts.push(n); n += jamo(ch).length; }
  return { at: (p: number) => { let i = 0; while (i + 1 < starts.length && starts[i + 1] <= p) i++; return i; }, to: (p: number) => { let i = 0; while (i < starts.length && starts[i] < p) i++; return i; } };
}
