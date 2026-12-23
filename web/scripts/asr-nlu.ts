/** 음성인식 결과 → 병원·의도 이해까지 이어서 채점한다. npx tsx scripts/asr-nlu.ts screen */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { HospitalMatcher, type Hospital } from '../src/nlu/hospitals';
import { understand } from '../src/nlu/intent';
import { read } from './node-planner';

const tag = process.argv[2] ?? 'screen', dir = new URL('../../data/eval/', import.meta.url), hs = read('hospitals.json').hospitals as Hospital[], m = new HospitalMatcher(hs), name = new Map(hs.map(h => [h.id, h.d]));
interface Row { set: string; ref: string; hyp: string; intent?: string; hospital?: string | null; condition?: string; errs: [number, number] }
const out: Record<string, unknown> = {};
const score = (rows: Row[], text: (r: Row) => string) => {
  let intent = 0, h = 0, top1 = 0, top3 = 0, wrongSure = 0, em = 0, emOk = 0, falseEm = 0; const misses: unknown[] = [];
  for (const r of rows) {
    const u = understand(text(r), m); if (u.intent === r.intent) intent++;
    if (r.intent === 'emergency') { em++; if (u.intent === 'emergency') emOk++; } else if (u.intent === 'emergency') falseEm++;
    if (r.hospital) {
      h++; const same = (id: string) => id === r.hospital || name.get(id) === name.get(r.hospital!), at = u.hospitals.findIndex(x => same(x.hospital.id));
      if (at === 0) top1++; if (at >= 0 && at < 3) top3++; if (u.sure && at !== 0) wrongSure++;
      if (at !== 0) misses.push({ ref: r.ref, heard: text(r), got: u.hospitals.slice(0, 3).map(x => x.hospital.d), sure: u.sure });
    }
  }
  const p = (a: number, b: number) => b ? +(a / b).toFixed(4) : null;
  return { n: rows.length, intent_accuracy: p(intent, rows.length), hospital_n: h, hospital_top1: p(top1, h), hospital_top3: p(top3, h), confident_but_wrong: p(wrongSure, h), emergency_n: em, emergency_recall: p(emOk, em), false_emergency: falseEm, misses: misses.slice(0, 40) };
};
let ref = false;
for (const f of readdirSync(dir).filter(f => f.startsWith(`asr_${tag}_`))) {
  const j = JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as { model: string; summary: Record<string, { cer?: number }>; rows: Row[] };
  for (const s of ['domain', 'heami']) {
    const rows = j.rows.filter(r => r.set === s && r.intent); if (!rows.length) continue;
    if (!ref || !out[`정답 문장(${s})`]) { out[`정답 문장(${s})`] = score(rows, r => r.ref); ref = true; }
    const x = score(rows, r => r.hyp); out[`${j.model} / ${s}`] = x;
    console.log(j.model.padEnd(24), s.padEnd(7), 'CER', j.summary[s].cer, '의도', x.intent_accuracy, '병원 1위', x.hospital_top1, '3위 안', x.hospital_top3, '확신하고 틀림', x.confident_but_wrong, '응급', x.emergency_recall);
  }
}
for (const s of ['domain', 'heami']) if (out[`정답 문장(${s})`]) { const x = out[`정답 문장(${s})`] as ReturnType<typeof score>; console.log('정답 문장'.padEnd(24), s, '의도', x.intent_accuracy, '병원 1위', x.hospital_top1, '3위 안', x.hospital_top3, '확신하고 틀림', x.confident_but_wrong); }
writeFileSync(new URL(`asr_nlu_${tag}.json`, dir), JSON.stringify(out, null, 1));
