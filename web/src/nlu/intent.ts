import model from './intent-model.json';
import { fuzzyFind, jamo, squash } from './hangul';
import { HospitalMatcher, isConfident, type Match } from './hospitals';

export type Intent = 'go_hospital' | 'call_hospital' | 'book_hospital' | 'hospital_hours' | 'find_department' | 'go_home' | 'bus_when' | 'where_alight' | 'repeat' | 'slower' | 'stop_speech' | 'boarded' | 'arrived' | 'lost' | 'emergency' | 'help' | 'favorites' | 'yes' | 'no' | 'unknown';
export interface Understanding { intent: Intent; confidence: number; hospitals: Match[]; sure: boolean; department: string | null; bus: string | null; text: string }

const M = model as unknown as { ngram: [number, number]; classes: Intent[]; vocab: string[]; idf: number[]; coef: number[][]; intercept: number[] };
const index = new Map(M.vocab.map((v, i) => [v, i]));

/** 학습 코드(ml/intent.py)와 같은 문자 n-gram TF-IDF 선형 분류 */
export function classify(flat: string): { intent: Intent; margin: number } {
  const s = '^' + flat + '$', tf = new Map<number, number>();
  for (let n = M.ngram[0]; n <= M.ngram[1]; n++) for (let i = 0; i + n <= s.length; i++) { const k = index.get(s.slice(i, i + n)); if (k !== undefined) tf.set(k, (tf.get(k) ?? 0) + 1); }
  if (!tf.size) return { intent: 'unknown', margin: -9 };
  let norm = 0; const x: [number, number][] = [];
  for (const [k, c] of tf) { const v = (1 + Math.log(c)) * M.idf[k]; x.push([k, v]); norm += v * v; }
  norm = Math.sqrt(norm);
  const scores = M.classes.map((c, ci) => ({ c, s: M.intercept[ci] + x.reduce((a, [k, v]) => a + M.coef[ci][k] * v / norm, 0) })).sort((a, b) => b.s - a.s);
  return { intent: scores[0].c, margin: scores[0].s - scores[1].s };
}

export const DEPARTMENTS = ['정신건강의학과', '재활의학과', '가정의학과', '통증의학과', '비뇨의학과', '이비인후과', '산부인과', '정형외과', '신경외과', '성형외과', '흉부외과', '소아청소년과', '피부과', '신경과', '한의원', '내과', '안과', '치과', '외과'];
/** 1등과 2등 의도의 점수 차가 이보다 작으면 되묻는다 */
const MIN_MARGIN = 0.3;
/** '숨이비인후과'처럼 과 이름이 이어지면 숨이 차다는 말이 아니다 */
const EMERGENCY = /119|일일구|구급차|살려|응급실|쓰러|숨이(?!비인후)|숨쉬|숨을|못일어나|꼼짝을못/;
/** 음성인식이 '구급차'를 '고급차'로 적어도 알아듣는다. 문턱은 병원 이름 4,236개와 학습 문장에서 가장 가까운 거리보다 작게 잡았다(scripts/em-scan.ts).
 *  '살려'는 '알려 줘'와, '일일구'는 병원 이름과 너무 가까워 소리로는 보지 않는다. 틀려도 119 화면이 열릴 뿐 전화는 걸리지 않는다. */
const EMERGENCY_SOUNDS = ([['구급차', 0.25], ['숨쉬기', 0.28], ['숨이막', 0.25], ['숨을못', 0.25], ['쓰러졌', 0.3], ['못일어나', 0.25], ['꼼짝을못', 0.35], ['응급실', 0.22]] as const).map(([w, t]) => [jamo(w), t] as const);
export const isEmergency = (flat: string) => EMERGENCY.test(flat) || (h => EMERGENCY_SOUNDS.some(([w, t]) => fuzzyFind(w, h).dist <= t))(jamo(flat));

const D: Record<string, number> = { 영: 0, 공: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 륙: 6, 칠: 7, 팔: 8, 구: 9 };
/** '육백이십삼번' → '623번' */
export function koreanNumbers(s: string): string {
  return s.replace(/[영공일이삼사오육륙칠팔구십백천]{2,}(?=번|다시|$)|[일이삼사오육칠팔구](?=번)/g, w => {
    if (!/[십백천]/.test(w)) return [...w].map(c => D[c]).join('');
    let total = 0, n = 0;
    for (const c of w) { const u = c === '천' ? 1000 : c === '백' ? 100 : c === '십' ? 10 : 0; if (u) { total += (n || 1) * u; n = 0; } else n = D[c]; }
    return String(total + n);
  }).replace(/(\d)(?:번)?다시(\d)/g, '$1-$2');
}
export function busNumber(text: string, routes?: Set<string>): string | null {
  const t = koreanNumbers(text.replace(/\s/g, '')), m = t.match(/(급행|순환|동구|북구|남구|서구|수성|달서|달성|성서|칠곡|팔공|가창|군위|직행)?(\d+(?:-\d+)?)번?/);
  if (!m) return null;
  const n = (m[1] ?? '') + m[2];
  return !routes || routes.has(n) ? n : null;
}

export function understand(raw: string, matcher: HospitalMatcher, routes?: Set<string>): Understanding {
  const text = raw.trim(), flat = squash(text);
  const base = { text, hospitals: [] as Match[], sure: false, department: null as string | null, bus: null as string | null };
  if (!flat) return { ...base, intent: 'unknown', confidence: 0 };
  if (isEmergency(flat)) return { ...base, intent: 'emergency', confidence: 1 };
  const hospitals = matcher.search(text), department = DEPARTMENTS.find(d => flat.includes(d)) ?? null;
  const top = hospitals[0];
  const plain = classify(flat);
  // 이름을 가리고 다시 분류한다. 짧은 대답('네', '탔어')이 병원 이름으로 오인되지 않게 한다.
  const useName = !!top && (top.score >= 0.8 || (/병원|의원|센터/.test(flat) && top.score >= 0.68));
  const masked = useName ? classify(flat.slice(0, top.span[0]) + '○' + flat.slice(top.span[1])) : plain;
  if (department && (!useName || top.score < 0.9)) {
    const c = classify(flat);
    if (!['call_hospital', 'book_hospital'].includes(c.intent)) return { ...base, department, hospitals: useName ? hospitals : [], intent: 'find_department', confidence: Math.max(0.5, c.margin) };
  }
  const named: Intent[] = ['go_hospital', 'call_hospital', 'book_hospital', 'hospital_hours'];
  let { intent, margin } = masked;
  if (useName && !named.includes(intent)) intent = 'go_hospital';
  if (margin < MIN_MARGIN && !useName) return { ...base, hospitals, intent: 'unknown', confidence: margin };
  if (!useName && intent === 'go_hospital' && !hospitals.length) return { ...base, intent: 'unknown', confidence: 0 };
  return { ...base, department, hospitals: named.includes(intent) ? hospitals : [], sure: useName && isConfident(hospitals), bus: intent === 'bus_when' ? busNumber(text, routes) : null, intent, confidence: margin };
}
