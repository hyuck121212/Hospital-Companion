import { statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MODEL_FILES } from '../src/asr/files';
import { EndDetector, resample } from '../src/asr/recorder';
import { DEFAULT_PREFS } from '../src/engine/types';
import { canWait, clock, elevatorText, eul, ro, sayRoute, toSteps } from '../src/lib/guide';
import { toICS } from '../src/lib/ics';
import { OffRoute, remainingStops } from '../src/lib/track';
import { HOME, HOSPITAL, TEN, tiny } from './tiny';

describe('쉬운 안내', () => {
  const it_ = tiny().plan(HOME, HOSPITAL, TEN, DEFAULT_PREFS).recommended!, s = toSteps(it_, '병원');
  it('걷기 → 타기 → 내리기 → 걷기 → 도착 순서로 하나씩 나눈다', () => expect(s.map(x => x.kind)).toEqual(['walk', 'board', 'ride', 'walk', 'arrive']));
  it('출입구 번호를 가장 크게 보여 준다', () => expect(s[0].big).toBe('1번 출입구'));
  it('엘리베이터가 있으면 지금 상태를 모른다고 밝힌다', () => expect(s[0].warn.join()).toContain('확인되지 않았어요'));
  it('모든 단계에 읽어 줄 말과 누를 단추가 있다', () => { for (const x of s) { expect(x.speech.length).toBeGreaterThan(5); expect(x.action).toBeTruthy(); } });
  it('첫차까지 오래 남으면 나중에 나서라고 한다', () => { const r = tiny().plan(HOME, HOSPITAL, new Date(2026, 11, 22, 4, 0), DEFAULT_PREFS).recommended!; expect(canWait(r)).toBeGreaterThan(5000); expect(canWait(it_)).toBe(0); });
  it('조사와 시각', () => { expect([ro('집'), ro('서울'), ro('나무'), eul('버스'), eul('집')]).toEqual(['집으로', '서울로', '나무로', '버스를', '집을']); expect(clock(13 * 3600 + 300)).toBe('오후 1시 5분'); expect(clock(24.5 * 3600)).toBe('오전 12시 30분'); expect(sayRoute('724-1')).toBe('724 다시 1번'); });
  it('승강기 원문에 없는 내용은 만들지 않는다', () => { expect(elevatorText('위치 미상')).toBeNull(); expect(elevatorText('(1F)3번출입구-(B1)')).toContain('지하 1층'); });
});
describe('위치 확인', () => {
  const path: [number, number][] = [[35.86, 128.6], [35.86, 128.61]], f = (lat: number, t: number, acc = 10) => ({ lat, lon: 128.605, acc, t });
  it('한 번 튄 위치로는 이탈이라 하지 않고 계속 벗어나야 알린다', () => { const o = new OffRoute(); expect(o.update(f(35.862, 0), path)).toBe('uncertain'); expect(o.update(f(35.86, 5000), path)).toBe('ok'); o.update(f(35.862, 10000), path); o.update(f(35.862, 20000), path); expect(o.update(f(35.862, 31000), path)).toBe('off'); });
  it('오차가 크면 판단하지 않는다', () => { const o = new OffRoute(); for (let t = 0; t < 1e5; t += 1e4) expect(o.update(f(35.87, t, 150), path)).toBe('uncertain'); });
  it('지난 정류장은 되돌아가지 않는다', () => { const s = [0, 1, 2, 3].map(i => ({ lat: 35.86, lon: 128.6 + i * 0.005 })); expect(remainingStops({ lat: 35.86, lon: 128.61, acc: 20, t: 0 }, s, 0)).toEqual({ passed: 2, known: true }); expect(remainingStops({ lat: 35.86, lon: 128.6, acc: 20, t: 0 }, s, 2)).toEqual({ passed: 2, known: false }); });
});
describe('말끝 판정', () => {
  const run = (v: number[]) => { const d = new EndDetector(); for (let i = 0; i < v.length; i++) { const r = d.push(v[i], 0.1); if (r !== 'go') return [r, +(i / 10).toFixed(1)]; } return ['go']; };
  const say = (s: number, v = 0.1) => Array(Math.round(s * 10)).fill(v);
  it('말하는 중간에 1.5초 쉬어도 끊지 않는다', () => expect(run([...say(0.5, 0.004), ...say(1), ...say(1.5, 0.004), ...say(1), ...say(3, 0.004)])).toEqual(['silence', 5.9]));
  it('아무 말이 없으면 8초 뒤 그만 듣는다', () => expect(run(say(12, 0.004))[0]).toBe('nothing'));
  it('시끄러운 버스 안에서도 말이 끝나면 멈춘다', () => expect(run([...say(1, 0.03), ...say(1.5, 0.15), ...say(4, 0.03)])[0]).toBe('silence'));
  it('적어 둔 음성 모델 크기가 실제 파일과 같다', () => { for (const [f, n] of Object.entries(MODEL_FILES)) expect(statSync(new URL(`../public/models/hospital-whisper-ko/onnx/${f}`, import.meta.url)).size).toBe(n); });
  it('48kHz를 16kHz로 줄인다', () => expect(resample(new Float32Array(48000).fill(0.5), 48000)).toHaveLength(16000));
});
it('달력 파일: 확정 여부를 밝히고 쉼표·줄바꿈을 처리한다', () => {
  const s = toICS({ id: 'a', hospitalId: 'h', hospital: '가, 나 병원', when: '2026-12-24T10:30', department: '내과', memo: '약\n신분증', status: 'preparing' }, '대구', 80);
  expect(s).toContain('DTSTART;TZID=Asia/Seoul:20261224T103000'); expect(s).toContain('SUMMARY:가\\, 나 병원 내과'); expect(s).toContain('아직 확정되지 않은'); expect(s).toContain('TRIGGER:-PT80M'); expect(s.split('\r\n').length).toBeGreaterThan(20);
});
