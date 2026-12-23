import { HospitalMatcher } from '../src/nlu/hospitals'; import { understand } from '../src/nlu/intent'; import { read } from './node-planner';
const m = new HospitalMatcher(read('hospitals.json').hospitals);
for (const s of ['경북대병원 가고 싶어', '경대병원 갈라 카는데', '동산병원 전화해 줘', '칠곡 경대 병원 가자', '파티마 병언 가고싶어', '영남대 병원 예약하고 싶어', '집에 가고 싶어', '육백이십삼번 버스 언제 와', '급행 오번 언제 와', '탔어', '네', '근처 내과 찾아줘', '119 불러줘', '가슴이 너무 아파', '다시 말해 줘', '더블유 병원 몇 시까지 해', '보훈병원', '오늘 날씨 어때', '어디서 내려야 돼']) {
  const t = performance.now(), u = understand(s, m); console.log(s, '→', u.intent, u.confidence.toFixed(2), u.sure ? '확신' : '', u.hospitals.slice(0, 3).map(h => `${h.hospital.d}:${h.score.toFixed(2)}`).join(', '), u.department ?? '', u.bus ?? '', `${(performance.now() - t).toFixed(0)}ms`);
}
