/** 응급으로 '들리는' 말의 문턱을 정한다: 학습 문장·병원 이름에서 헛경보가 나지 않는 선. npx tsx scripts/em-scan.ts */
import { readFileSync } from 'node:fs';
import { fuzzyFind, jamo, squash } from '../src/nlu/hangul';
import { read } from './node-planner';
const KEYS = ['구급차', '일일구', '숨쉬기', '숨이막', '숨을못', '쓰러졌', '쓰러지', '못일어나', '꼼짝을못', '살려줘', '살려주', '사람살려', '응급실'].map(k => [k, jamo(k)] as const);
const names = (read('hospitals.json').hospitals as { d: string }[]).map(h => squash(h.d));
const sents = (JSON.parse(readFileSync(new URL('../../data/cache/train_sents.json', import.meta.url), 'utf8')) as { text: string; intent: string }[]).filter(r => r.intent !== 'emergency').map(r => squash(r.text));
for (const [k, j] of KEYS) {
  const top = (a: string[]) => [...new Set(a)].map(s => [s, fuzzyFind(j, jamo(s)).dist] as const).sort((a, b) => a[1] - b[1]).slice(0, 4).map(([s, d]) => `${s} ${d.toFixed(2)}`).join(', ');
  console.log(k, j.length, '| 이름:', top(names), '| 문장:', top(sents));
}
for (const [a, b] of [['구급차', '구급자'], ['구급차', '고급차'], ['구급차', '쿠급차'], ['숨쉬기', '숨식이'], ['일일구', '이루구'], ['일일구', '이를구'], ['꼼짝을못', '빌못']]) console.log(a, b, fuzzyFind(jamo(a), jamo(b)).dist.toFixed(2));
