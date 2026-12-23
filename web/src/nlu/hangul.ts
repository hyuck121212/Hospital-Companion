const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ', JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ', JONG = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';

/** 음절을 자모로 푼다. 소리 없는 초성 ㅇ은 '°'로 남겨 '경대'와 '영대'를 구분한다. */
export function jamo(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.charCodeAt(0) - 0xac00;
    if (c < 0 || c > 11171) { out += ch; continue; }
    const cho = CHO[Math.floor(c / 588)], jong = JONG[c % 28];
    out += (cho === 'ㅇ' ? '°' : cho) + JUNG[Math.floor(c % 588 / 28)] + (jong === ' ' ? '' : jong);
  }
  return out;
}
export const squash = (s: string) => s.toLowerCase().replace(/[\s.,?!~'"·()\-_/]/g, '');

/** 비슷하게 들리는 자모는 바꿔도 비용이 작다 */
const GROUPS = ['ㅐㅔ', 'ㅒㅖ', 'ㅙㅚㅞ', 'ㅓㅗ', 'ㅡㅜ', 'ㅓㅡ', 'ㄱㅋㄲ', 'ㄷㅌㄸ', 'ㅂㅍㅃ', 'ㅈㅊㅉ', 'ㅅㅆ', 'ㄴㅇㅁ', 'ㄹㄴ', 'ㅢㅣ', 'ㅏㅑ', 'ㅓㅕ', 'ㅗㅛ', 'ㅜㅠ', 'ㅞㅔ'];
const near = new Set<string>();
for (const g of GROUPS) for (const a of g) for (const b of g) if (a !== b) near.add(a + b);
const sub = (a: string, b: string) => a === b ? 0 : near.has(a + b) ? 0.45 : a === '°' || b === '°' ? 0.8 : 1;

/** needle이 hay의 어느 부분과 가장 비슷한지(부분 정렬). 돌려주는 거리는 needle 길이로 나눈 값. */
export function fuzzyFind(needle: string, hay: string): { dist: number; start: number; end: number } {
  const n = needle.length, m = hay.length;
  if (!n) return { dist: 1, start: 0, end: 0 };
  let prev = new Float64Array(m + 1), cur = new Float64Array(m + 1);
  let ps = Int32Array.from({ length: m + 1 }, (_, i) => i), cs = new Int32Array(m + 1);
  for (let i = 1; i <= n; i++) {
    cur[0] = i; cs[0] = 0;
    for (let j = 1; j <= m; j++) {
      const a = prev[j - 1] + sub(needle[i - 1], hay[j - 1]), b = prev[j] + 1, c = cur[j - 1] + 1;
      if (a <= b && a <= c) { cur[j] = a; cs[j] = ps[j - 1]; } else if (b <= c) { cur[j] = b; cs[j] = ps[j]; } else { cur[j] = c; cs[j] = cs[j - 1]; }
    }
    [prev, cur] = [cur, prev]; [ps, cs] = [cs, ps];
  }
  let e = 0; for (let j = 1; j <= m; j++) if (prev[j] < prev[e]) e = j;
  return { dist: prev[e] / n, start: ps[e], end: e };
}
