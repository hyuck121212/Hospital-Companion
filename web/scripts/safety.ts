/** 새 응급 문장 세트(ml/safety_set.py)의 전사에서 응급 재현율과 헛경보를 센다: npx tsx scripts/safety.ts base-full */
import { readFileSync } from 'node:fs';
import { squash } from '../src/nlu/hangul';
import { isEmergency } from '../src/nlu/intent';
for (const n of process.argv.slice(2)) {
  const rows = JSON.parse(readFileSync(new URL(`../../data/eval/safety_${n}.json`, import.meta.url), 'utf8')) as { text: string; hyp: string; emergency: boolean; condition: string }[];
  for (const [k, f] of [['정답 문장', (r: typeof rows[0]) => r.text], ['받아쓴 문장', (r: typeof rows[0]) => r.hyp]] as const) {
    const e = rows.filter(r => r.emergency), o = rows.filter(r => !r.emergency), hit = e.filter(r => isEmergency(squash(f(r)))), fa = o.filter(r => isEmergency(squash(f(r))));
    console.log(n, k, `응급 ${hit.length}/${e.length}, 헛경보 ${fa.length}/${o.length}`);
    console.log('  놓침:', e.filter(r => !hit.includes(r)).map(r => `${r.text} → ${f(r)}`).join(' / ')); console.log('  헛경보:', fa.map(r => `${r.text} → ${f(r)}`).join(' / '));
  }
}
