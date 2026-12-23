import { useEffect, useState } from 'react';
import { plan } from '../api';
import type { Itinerary, Place, PlanResult, Prefs } from '../engine/types';
import { about, canWait, clock, ro } from '../lib/guide';
import { byId, Note, tel, Title, useApp, useVoice, Icon } from './kit';

const stairText = (it: Itinerary) => it.stairs ? `계단 ${it.stairs}곳 있음` : it.stepFree ? it.legs.some(l => l.kind === 'subway') ? '없음 (지도와 공식 역 자료 기준)' : '지도에 표시된 계단 없음' : '확인되지 않음';
export const summary = (it: Itinerary) => it.legs.filter(l => l.kind === 'bus' || l.kind === 'subway').map(l => l.kind === 'bus' ? `${l.options[0].route}번 버스` : l.kind === 'subway' ? `지하철 ${l.line}호선` : '').join(' → ') || '걸어서';
function Card({ it, title, pick, on }: { it: Itinerary; title: string; pick?: boolean; on(): void }) {
  const wait = canWait(it);
  return <section className={`card ${pick ? 'pick' : ''}`} aria-label={title}><div><span className="tag">{title}</span></div><h2>{summary(it)}</h2>
    {wait > 0 && <p className="note warn"><b>지금은 차가 없어요. {clock(it.depart + wait)}에 나서세요.</b></p>}
    <dl className="facts"><dt>걸리는 시간</dt><dd>약 {Math.round(it.minutes - wait / 60)}분 ({clock(it.arrive)} 도착)</dd><dt>모두 걷는 거리</dt><dd>약 {about(it.walkM)}</dd><dt>한 번에 가장 길게</dt><dd>약 {about(it.longestWalkM)}</dd><dt>갈아타기</dt><dd>{it.transfers ? `${it.transfers}번` : '없음'}</dd><dt>계단</dt><dd>{stairText(it)}</dd>{it.elevatorRides > 0 && <><dt>엘리베이터</dt><dd>{it.elevatorRides}번 탐 (지금 움직이는지 확인 안 됨)</dd></>}</dl>
    <button className={pick ? 'primary' : ''} onClick={on}>이 길로 가기</button></section>;
}
export function Routes({ from, to, hid, busOnly }: { from: Place; to: Place; hid: string | null; busOnly?: boolean }) {
  const { saved, ask, say, go, setTrip, hospitals } = useApp(), h = byId(hospitals, hid);
  const [prefs, setPrefs] = useState<Prefs>({ ...saved.prefs, ...(busOnly ? { busOnly } : {}) }), [r, setR] = useState<PlanResult | null>(null), [err, setErr] = useState(false), [first, setFirst] = useState<'walk' | 'fast' | 'few'>('walk'), [tomorrow, setTomorrow] = useState(false), [warnStairs, setWarn] = useState(false);
  const day = () => { const d = new Date(); if (tomorrow) { d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); } return d; };
  const start = (it: Itinerary) => { setTrip({ it, from, to, hid, step: 0, startedAt: Date.now() }); go({ n: 'guide' }); };
  const best = r && (first === 'fast' ? r.fastest : first === 'few' ? r.fewestTransfers : r.recommended);
  useEffect(() => { let on = true; setR(null); setErr(false); plan(from, to, day(), prefs).then(x => on && setR(x)).catch(() => on && setErr(true)); return () => { on = false; }; }, [prefs, tomorrow]);
  useEffect(() => {
    if (err) return void say('길을 계산하지 못했어요.');
    if (!r) return;
    if (!best) return void say(r.message + (r.status === 'no_step_free' ? ' 버스만 타는 길을 찾아볼 수 있어요.' : ''));
    ask(`${tomorrow ? '내일 오전 9시 출발이에요. ' : ''}${summary(best).replace(/→/g, ', 그다음 ')}. ${canWait(best) ? `지금은 차가 없어요. ${clock(best.depart + canWait(best))}에 나서세요. ` : ''}약 ${Math.round(best.minutes - canWait(best) / 60)}분 걸리고, 걷는 거리는 모두 약 ${about(best.walkM).replace('m', '미터')}예요. ${best.transfers ? `${best.transfers}번 갈아타요. ` : '갈아타지 않아요. '}${best.stairs ? '계단이 있어요. ' : best.stepFree ? '' : '계단이 있는지 확인되지 않았어요. '}이 길로 가시겠어요?`);
  }, [r, err, first]);
  useVoice(u => {
    const t = u.text.replace(/\s/g, '');
    if (/빠른|빨리/.test(t)) { setFirst('fast'); return true; } if (/환승|갈아타/.test(t)) { setFirst('few'); return true; } if (/적게걷|덜걷|조금걷/.test(t)) { setFirst('walk'); return true; }
    if (/버스만|버스로/.test(t)) { setPrefs({ ...prefs, busOnly: true }); return true; }
    if (best && (u.intent === 'yes' || /이길로|출발|가자/.test(t))) { start(best); return true; }
    return false;
  });
  const alt = r && best ? ([[r.recommended, '걷기 적은 길'], [r.fastest, '가장 빠른 길'], [r.fewestTransfers, '환승 적은 길'], [r.lessWalkSlower, '더 걸리지만 덜 걷는 길']] as [Itinerary | null, string][]).filter(([x], i, a) => x && x !== best && a.findIndex(y => y[0] === x) === i) : [];
  return <><Title>{ro(to.name)} 가는 길</Title><p>출발: <b>{from.name}</b>{tomorrow && ' · 내일 오전 9시'}</p>
    {!r && !err && <div className="card" role="status"><h2>걷기 적은 길을 찾고 있어요</h2><p>계단 있는 곳은 빼고 찾아요. 몇 초 걸릴 수 있어요.</p></div>}
    {err && <Note kind="err">길을 계산하지 못했어요. 인터넷 연결을 확인하고 다시 열어 주세요.</Note>}
    {best && <Card it={best} pick title={first === 'fast' ? '가장 빠른 길' : first === 'few' ? '환승 적은 길' : '걷기 적은 길'} on={() => start(best)} />}
    {best && <Note>시간표로 계산했어요. 실시간 조회 미연결이라 실제 시간은 다를 수 있어요.</Note>}
    {r && !best && <><Note kind="err">{r.message}</Note>
      {r.status === 'no_step_free' && <p>계단이 있는 길은 저절로 안내하지 않아요. 아래에서 다른 방법을 골라 주세요.</p>}
      {r.status === 'no_service' && !tomorrow && <button className="primary" onClick={() => setTomorrow(true)}>내일 오전 9시 길 보기</button>}
      {(r.status === 'no_step_free' || r.status === 'none') && !prefs.busOnly && <button className="primary" onClick={() => setPrefs({ ...prefs, busOnly: true })}><Icon n="bus" />버스만 타는 길 찾기</button>}
      {r.status === 'walk_limit' && prefs.maxWalkM < 2500 && <button className="primary" onClick={() => setPrefs({ ...prefs, maxWalkM: 2500, maxContinuousWalkM: 1500 })}>더 걷더라도 찾기 (2.5km까지)</button>}
      {h?.p && <a className="btn" href={tel(h.p)}><Icon n="phone" />병원에 오는 길 물어보기</a>}</>}
    {alt.length > 0 && <details><summary>다른 길 보기 ({alt.length})</summary><div className="stack">{alt.map(([it, t]) => <Card key={t} it={it!} title={t} on={() => start(it!)} />)}</div></details>}
    {r && <details><summary>길 찾는 방법 바꾸기</summary><div className="stack"><div className="row"><button aria-pressed={first === 'walk'} onClick={() => setFirst('walk')}>걷기 적은 길</button><button aria-pressed={first === 'fast'} onClick={() => setFirst('fast')}>가장 빠른 길</button><button aria-pressed={first === 'few'} onClick={() => setFirst('few')}>환승 적은 길</button></div>
      <button aria-pressed={prefs.busOnly} onClick={() => setPrefs({ ...prefs, busOnly: !prefs.busOnly })}>버스만 타기</button>
      <button aria-pressed={prefs.avoidStairs} onClick={() => { setWarn(false); setPrefs({ ...prefs, avoidStairs: true }); }}>계단 피하기</button>
      {prefs.avoidStairs ? warnStairs ? <><Note kind="warn">계단을 오르내려야 할 수 있어요. 괜찮으세요?</Note><button onClick={() => setPrefs({ ...prefs, avoidStairs: false })}>네, 계단도 괜찮아요</button></> : <button onClick={() => setWarn(true)}>계단 이용 가능</button> : <Note kind="warn">지금은 계단이 있는 길도 함께 찾고 있어요.</Note>}</div></details>}
  </>;
}
