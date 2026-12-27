import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { BASE, departures, hasBrowserSpeech, hasMic, inArea, leaveBy, live, loadAsr, locate, near, places, type EarState, type Live } from '../api';
import type { Board, NearStop } from '../engine/board';
import type { Place } from '../engine/types';
import { haversine } from '../engine/walk';
import { clock } from '../lib/guide';
import { toICS } from '../lib/ics';
import { hasKorean } from '../lib/speech';
import { EMPTY, wipe, type Appointment } from '../lib/store';
import type { Hospital, Match } from '../nlu/hospitals';
import { DEPARTMENTS } from '../nlu/intent';
import { EarBox } from './App';
import { byId, Icon, Note, tel, Title, todayHours, toPlace, useApp, useVoice, type Purpose } from './kit';

export function Home({ ear, level }: { ear: EarState | null; level: number }) {
  const { go, saved, mic, trip, hospitals } = useApp();
  const next = saved.appointments.filter(a => +new Date(a.when) > Date.now() - 3600e3).sort((a, b) => a.when.localeCompare(b.when))[0];
  return <>
    <Title>어느 병원에 가세요?</Title>
    {trip && <button className="primary" onClick={() => go({ n: 'guide' })}>가던 길 이어서 보기</button>}
    <button data-mic className={`primary mic ${ear ? 'on' : ''}`} onClick={mic} disabled={!hospitals.length}><Icon n={ear ? 'stop' : 'mic'} size={88} />{ear ? '다 말했어요' : '병원 가기'}<span style={{ fontWeight: 500, fontSize: '1rem' }}>{ear ? '말을 멈추시면 저절로 끝나요' : '누르고 병원 이름을 말씀하세요'}</span></button>
    {ear && <EarBox ear={ear} level={level} />}
    <button onClick={() => go({ n: 'type' })}><Icon n="pen" />글자로 찾기</button>
    <div className="row"><button onClick={() => go({ n: 'favorites' })}><Icon n="star" />자주 가는 병원</button>
      <button onClick={() => saved.home ? go({ n: 'origin', to: saved.home, hid: null }) : go({ n: 'setHome' })}><Icon n="home" />집으로 가기</button></div>
    {next && <button className="left" onClick={() => go({ n: 'appts' })}><Icon n="cal" />{when(next.when)} {next.hospital}</button>}
    <div className="row"><button onClick={() => go({ n: 'buses', bus: null })}><Icon n="bus" />버스 시간</button>
      <button onClick={() => go({ n: 'appts' })}><Icon n="cal" />예약 메모</button><button onClick={() => go({ n: 'settings' })}><Icon n="cog" />설정</button></div>
  </>;
}
const when = (iso: string) => { const d = new Date(iso); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${clock(d.getHours() * 3600 + d.getMinutes() * 60)}`; };

export function TypeSearch() {
  const { matcher, go } = useApp(), [q, setQ] = useState('');
  const found = useMemo(() => q.trim().length > 1 && matcher ? matcher.search(q, 8) : [], [q, matcher]);
  const dept = DEPARTMENTS.find(d => q.replace(/\s/g, '').includes(d));
  return <><Title>병원 이름을 적어 주세요</Title>
    <form role="search" onSubmit={e => { e.preventDefault(); if (found[0]) go({ n: 'pick', matches: found, text: q, then: 'go' }); }}><label>병원 이름<input value={q} onChange={e => setQ(e.target.value)} enterKeyHint="search" autoComplete="off" /></label></form>
    <div aria-live="polite" className="stack">{q.trim().length > 1 && !found.length && <p>찾는 이름이 없어요. 다른 이름으로 적어 보세요.</p>}
      {found.map(m => <HospitalButton key={m.hospital.id} h={m.hospital} onClick={() => go({ n: 'hospital', h: m.hospital, then: 'go' })} />)}</div>
    {dept && <button className="primary" onClick={() => go({ n: 'dept', dept })}>{dept} 진료하는 곳 모두 보기</button>}
    <h2>진료과로 찾기</h2><div className="row">{['내과', '정형외과', '안과', '치과', '이비인후과', '신경과', '피부과', '비뇨의학과', '재활의학과'].map(d => <button key={d} onClick={() => go({ n: 'dept', dept: d })}>{d}</button>)}</div>
  </>;
}
const HospitalButton = ({ h, onClick, extra }: { h: Hospital; onClick(): void; extra?: string }) =>
  <button className="left" onClick={onClick}><span><span style={{ fontSize: '1.2rem' }}>{h.d}</span><br /><span style={{ fontWeight: 500 }}>{h.g} {h.o} · {h.t}{extra ? ` · ${extra}` : ''}</span></span></button>;

export function Pick({ matches, text, then }: { matches: Match[]; text: string; then: Purpose }) {
  const { go, ask, home } = useApp(), hs = matches.slice(0, 4).map(m => m.hospital);
  const ordinal = ['첫', '두', '세', '네'];
  useEffect(() => ask(hs.length === 1 ? `${hs[0].g} ${hs[0].d} 맞으세요? 네, 아니요로 말씀해 주세요.` : `비슷한 병원이 ${hs.length}곳 있어요. ${hs.map((h, i) => `${ordinal[i]} 번째, ${h.g} ${h.d}.`).join(' ')} 몇 번째인가요?`), []);
  useVoice(u => {
    const t = u.text.replace(/\s/g, ''), i = [/첫|처음|일번|1번|하나/, /두번|둘|이번|2번/, /세번|셋|삼번|3번/, /네번|넷|사번|4번/].findIndex(r => r.test(t));
    if (i >= 0 && hs[i]) { go({ n: 'hospital', h: hs[i], then }); return true; }
    if (u.intent === 'yes' && hs.length === 1) { go({ n: 'hospital', h: hs[0], then }); return true; }
    if (u.intent === 'no') { home(); return true; }
    const again = u.hospitals.find(m => hs.includes(m.hospital)); // 후보 가운데 하나를 다시 말한 경우
    if (again && !u.sure) { go({ n: 'hospital', h: again.hospital, then }); return true; }
    return false;
  });
  return <><Title>어느 병원인가요?</Title><p>&ldquo;{text}&rdquo;로 들었어요.</p>
    {hs.map(h => <HospitalButton key={h.id} h={h} onClick={() => go({ n: 'hospital', h, then })} />)}<button onClick={() => go({ n: 'type' })}>여기 없어요</button></>;
}

export function HospitalCard({ h, then }: { h: Hospital; then: Purpose }) {
  const { go, ask, saved, update, back, departments } = useApp(), fav = saved.favorites.includes(h.id), hours = todayHours(h), closed = !!h.h && /일요일/.test(hours ?? '') && /휴진/.test(hours ?? '');
  const start = () => go({ n: 'origin', to: toPlace(h), hid: h.id });
  const call = h.p ? `전화번호는 ${h.p.split('').map(c => c === '-' ? ',' : c).join(' ')} 입니다. ` : '전화번호 자료가 없어요. ';
  useEffect(() => ask(then === 'go' ? `${h.g} ${h.o}에 있는 ${h.d} 맞으세요?${closed ? ' 오늘은 휴진으로 나와 있어요.' : ''} 맞으면 네라고 말씀하세요.` : then === 'hours' ? `${h.d}. ${hours ?? '진료 시간 자료가 없어요'}. 가기 전에 전화로 확인하세요.` : `${h.d}. ${call}${then === 'book' ? '예약은 병원에 전화해서 직접 하셔야 해요. ' : ''}초록색 전화 단추를 누르세요.`), []);
  useVoice(u => {
    if (u.intent === 'yes' || (u.intent === 'go_hospital' && !u.sure)) { start(); return true; }
    if (u.intent === 'no') { back(); return true; }
    return false;
  });
  const callBtn = h.p ? <a className={`btn ${then === 'go' ? '' : 'primary'}`} href={tel(h.p)}><Icon n="phone" />전화하기 {h.p}</a> : <Note>공공자료에 전화번호가 없어요.</Note>;
  const goBtn = <button className={then === 'go' ? 'primary' : ''} onClick={start}><Icon n="pin" />{then === 'go' ? '맞아요, 길 찾기' : '길 찾기'}</button>;
  return <><Title>{h.d}</Title>
    <div className="card"><dl className="facts"><dt>주소</dt><dd>{h.a}</dd><dt>종류</dt><dd>{h.t}</dd><dt>오늘 진료</dt><dd>{hours ?? '자료 없음 — 전화로 확인'}</dd>{h.h?.lunch && <><dt>점심</dt><dd>{h.h.lunch}</dd></>}{h.h?.reception && <><dt>접수</dt><dd>{h.h.reception}</dd></>}</dl></div>
    {closed && <Note kind="warn">오늘은 쉬는 날로 나와 있어요. 가기 전에 꼭 전화하세요.</Note>}
    {then === 'go' ? <>{goBtn}{callBtn}</> : <>{callBtn}{goBtn}</>}
    {then === 'book' && <Note>이 앱은 예약을 대신하지 않아요. 전화로 예약한 뒤 메모해 두세요.</Note>}
    <div className="row"><button aria-pressed={fav} onClick={() => update({ favorites: fav ? saved.favorites.filter(x => x !== h.id) : [...saved.favorites, h.id] })}><Icon n="star" />{fav ? '자주 가는 병원에서 빼기' : '자주 가는 병원에 넣기'}</button>
      <button onClick={() => go({ n: 'appt', h, id: null })}><Icon n="cal" />예약 메모</button></div>
    <details><summary>자세한 정보</summary><p>진료과: {h.q.map(i => departments[i]).filter(Boolean).join(', ') || '자료 없음'}</p>{h.h?.sunday && <p>일요일: {h.h.sunday}</p>}{h.h?.holiday && <p>공휴일: {h.h.holiday}</p>}{h.h?.place && <p>병원이 적은 위치 안내: {h.h.place}</p>}
      {h.w && <a className="btn" href={/^https?:/.test(h.w) ? h.w : 'http://' + h.w} target="_blank" rel="noopener noreferrer">병원 홈페이지 열기</a>}<p className="small">건강보험심사평가원 공개자료 기준이라 지금과 다를 수 있어요.</p></details>
  </>;
}

function useHere() {
  const { saved, update } = useApp(), [here, set] = useState<(Place & { acc: number }) | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const find = async () => {
    setBusy(true); setErr('');
    try { const p = await locate(); if (!saved.consent.location) update({ consent: { ...saved.consent, location: true } }); setBusy(false);
      if (!inArea(p)) { setErr('지금 계신 곳은 안내할 수 있는 대구 지역 밖이에요.'); return null; }
      const v = { name: '지금 있는 곳', lat: p.lat, lon: p.lon, acc: p.acc }; set(v); return v;
    } catch (e) { setBusy(false); setErr((e as GeolocationPositionError).code === 1 ? '위치 사용이 막혀 있어요. 아래에서 출발하는 곳을 적어 주세요.' : '지금 위치를 찾지 못했어요. 아래에서 출발하는 곳을 적어 주세요.'); return null; }
  };
  return { here, err, busy, find };
}
function PlaceSearch({ onPick, label }: { onPick(p: Place): void; label: string }) {
  const [q, setQ] = useState(''), [list, setList] = useState<Place[] | null>(null);
  useEffect(() => { if (q.trim().length < 2) { setList(null); return; } let on = true; const t = setTimeout(() => places(q).then(r => on && setList(r)).catch(() => on && setList([])), 250); return () => { on = false; clearTimeout(t); }; }, [q]);
  return <div className="stack"><label>{label}<input value={q} onChange={e => setQ(e.target.value)} placeholder="예: 반월당역" autoComplete="off" /></label>
    <div aria-live="polite" className="stack">{list && !list.length && <p>그런 이름을 찾지 못했어요.</p>}{list?.map(p => <button key={p.name} className="left" onClick={() => onPick(p)}><Icon n="pin" />{p.name}</button>)}</div></div>;
}
export function Origin({ to, hid, busOnly }: { to: Place; hid: string | null; busOnly?: boolean }) {
  const { saved, go, replace, ask } = useApp(), { here, err, busy, find } = useHere(), [near1, setNear] = useState<NearStop | null>(null), [cand, setCand] = useState<Place[]>([]);
  const pick = (from: Place) => go({ n: 'routes', from, to, hid, busOnly });
  const locateGo = async () => { const p = await find(); if (!p) return; if (p.acc > 300) { const s = await near(p.lat, p.lon, 1); setNear(s[0]); ask(`위치가 정확하지 않아요. ${s[0].name} 정류장 근처가 맞으세요?`); } else replace({ n: 'routes', from: p, to, hid, busOnly }); };
  const atHome = !!saved.home && hid !== null;
  useEffect(() => ask(`어디에서 출발하세요? 지금 있는 곳이면 여기, ${atHome ? '집이면 집, ' : ''}아니면 역이나 정류장 이름을 말씀하세요.`), []);
  useVoice(u => {
    const t = u.text.replace(/\s/g, '');
    if (cand.length && u.intent === 'yes') { pick(cand[0]); return true; }
    if (cand.length && u.intent === 'no') { setCand([]); ask('그럼 역이나 정류장 이름을 다시 말씀해 주세요.'); return true; }
    if (near1 && here && u.intent === 'yes') { pick(here); return true; }
    if (/여기|지금|현재|이곳/.test(t)) { void locateGo(); return true; }
    if (atHome && /집/.test(t)) { pick(saved.home!); return true; }
    if (t.length < 2 || ['repeat', 'slower', 'stop_speech', 'help', 'no'].includes(u.intent)) return false;
    void places(u.text).then(r => { setCand(r); if (r.length) ask(`${r[0].name}에서 출발하세요?`); else ask('그 이름을 찾지 못했어요. 역이나 정류장 이름을 다시 말씀해 주세요.'); }); return true;
  });
  return <><Title>어디에서 출발하세요?</Title><p>가는 곳: <b>{to.name}</b></p>
    {cand.length > 0 && <div className="card pick"><h2>이곳이 맞나요?</h2>{cand.slice(0, 3).map(p => <button key={p.name} onClick={() => pick(p)}>{p.name}</button>)}</div>}
    <button className="primary" onClick={() => void locateGo()} disabled={busy}><Icon n="pin" />{busy ? '위치를 찾고 있어요' : '지금 있는 곳에서'}</button>
    {err && <Note kind="err">{err}</Note>}
    {near1 && here && <Note kind="warn">위치가 약 {Math.round(here.acc)}m 정도 틀릴 수 있어요. <b>{near1.name}</b> 정류장 근처가 맞으면 누르세요.<button style={{ marginTop: 12 }} onClick={() => pick(here)}>맞아요</button></Note>}
    {atHome && <button onClick={() => pick(saved.home!)}><Icon n="home" />집에서</button>}
    <PlaceSearch label="다른 곳에서 (역·정류장 이름)" onPick={pick} />
    <p className="small">위치는 이 기기 안에서 길을 계산할 때만 쓰고 보내거나 저장하지 않아요.</p></>;
}
export function Dept({ dept }: { dept: string }) {
  const { hospitals, departments, go, saved, say } = useApp(), { here, err, busy, find } = useHere(), at = here ?? saved.home;
  const idx = departments.indexOf(dept);
  const list = useMemo(() => hospitals.filter(h => idx >= 0 ? h.q.includes(idx) : h.t.includes(dept) || h.n.includes(dept)).map(h => ({ h, m: at ? haversine(at.lat, at.lon, h.y, h.x) : 0 })).sort((a, b) => at ? a.m - b.m : a.h.d.localeCompare(b.h.d, 'ko')).slice(0, 8), [at, hospitals]);
  useEffect(() => { void say(`${dept} 진료하는 곳이에요. ${at ? '가까운 순서예요.' : '가까운 곳을 보려면 지금 위치 단추를 누르세요.'} 진료하는지는 전화로 확인하세요.`); }, [!!at]);
  return <><Title>{dept} 진료하는 곳</Title>{!here && <button className="primary" onClick={() => void find()} disabled={busy}><Icon n="pin" />{busy ? '찾고 있어요' : '지금 위치에서 가까운 순서로'}</button>}{err && <Note kind="err">{err}</Note>}
    {!list.length && <p>자료에서 찾지 못했어요.</p>}{list.map(({ h, m }) => <HospitalButton key={h.id} h={h} extra={at ? `직선으로 ${m < 1000 ? Math.round(m / 10) * 10 + 'm' : (m / 1000).toFixed(1) + 'km'}` : undefined} onClick={() => go({ n: 'hospital', h, then: 'go' })} />)}
    <Note>어느 과로 가야 할지는 이 앱이 정해 드리지 않아요. 병원에 전화로 물어보세요.</Note></>;
}

export function Favorites() {
  const { saved, hospitals, go, ask } = useApp(), hs = saved.favorites.map(id => byId(hospitals, id)).filter((h): h is Hospital => !!h);
  useEffect(() => ask(hs.length ? `자주 가는 병원이에요. ${hs.slice(0, 3).map(h => h.d).join(', ')}. 어디로 가세요?` : '아직 넣어 둔 병원이 없어요. 병원 이름을 말씀해 주세요.'), []);
  return <><Title>자주 가는 병원</Title>{!hs.length && <p>아직 없어요. 병원을 찾은 뒤 &lsquo;자주 가는 병원에 넣기&rsquo;를 누르세요.</p>}
    {hs.map(h => <HospitalButton key={h.id} h={h} onClick={() => go({ n: 'hospital', h, then: 'go' })} />)}<button onClick={() => go({ n: 'type' })}><Icon n="pen" />병원 찾기</button></>;
}

export function SetHome() {
  const { saved, update, back, say } = useApp(), { here, err, busy, find } = useHere(), [name, setName] = useState('');
  const keep = (p: Place) => { update({ home: { name: '집', lat: p.lat, lon: p.lon } }); void say('집을 저장했어요.'); back(); };
  useEffect(() => { void say('집 위치를 정해 주세요. 지금 집에 계시면 초록색 단추를 누르세요.'); }, []);
  return <><Title>집 위치 정하기</Title>{saved.home && <Note>집이 이미 저장되어 있어요. 새로 정하면 바뀌어요.</Note>}
    <button className="primary" disabled={busy} onClick={async () => { const p = await find(); if (p) { const s = await near(p.lat, p.lon, 1); setName(s[0].name); } }}><Icon n="home" />{busy ? '위치를 찾고 있어요' : '지금 집에 있어요'}</button>
    {err && <Note kind="err">{err}</Note>}
    {here && name && <div className="card pick"><h2>{name} 정류장 근처가 맞나요?</h2><p>위치 오차 약 {Math.round(here.acc)}m</p><button className="primary" onClick={() => keep(here)}>맞아요, 저장</button></div>}
    <PlaceSearch label="집에서 가까운 역이나 정류장" onPick={keep} /><p className="small">이 기기에만 저장돼요.</p></>;
}

export function Appointments() {
  const { saved, update, go, hospitals } = useApp(), [sure, setSure] = useState('');
  const list = [...saved.appointments].sort((a, b) => a.when.localeCompare(b.when));
  return <><Title>예약 메모</Title><Note>적어 두는 메모예요. 병원에 예약이 되는 것은 아니에요.</Note>{!list.length && <p>적어 둔 예약이 없어요.</p>}
    {list.map(a => { const h = byId(hospitals, a.hospitalId); return <div className="card" key={a.id}><span className={a.status === 'confirmed' ? 'tag' : ''}>{a.status === 'confirmed' ? '병원에 확인했어요' : '아직 확인 전'}</span><h2>{a.hospital}</h2><p><b>{when(a.when)}</b>{a.department && ` · ${a.department}`}</p>{a.memo && <p>{a.memo}</p>}
      <Leave a={a} h={h} /><div className="row">{h && <button className="primary" onClick={() => go({ n: 'hospital', h, then: 'go' })}>길 찾기</button>}<button onClick={() => go({ n: 'appt', h, id: a.id })}>고치기</button>
        <button className={sure === a.id ? 'danger' : ''} onClick={() => sure === a.id ? update({ appointments: saved.appointments.filter(x => x.id !== a.id) }) : setSure(a.id)}>{sure === a.id ? '정말 지우기' : '지우기'}</button></div></div>; })}
    <button className="primary" onClick={() => go({ n: 'appt', h: null, id: null })}>새 메모 적기</button></>;
}
/** 집에서 몇 시에 나서면 되는지 + 휴대전화 달력으로 내보내기 */
function Leave({ a, h }: { a: Appointment; h: Hospital | null }) {
  const { saved } = useApp(), [out, setOut] = useState<Date | null | undefined>(undefined), can = saved.home && h && +new Date(a.when) > Date.now();
  useEffect(() => { let on = true; if (can) leaveBy(saved.home!, toPlace(h!), new Date(a.when), saved.prefs).then(r => on && setOut(r?.leave ?? null)).catch(() => on && setOut(null)); return () => { on = false; }; }, []);
  const file = () => { const before = out ? Math.round((+new Date(a.when) - +out) / 60e3) : null, u = URL.createObjectURL(new Blob([toICS(a, h?.a ?? '', before)], { type: 'text/calendar' })), l = document.createElement('a'); l.href = u; l.download = '병원예약.ics'; l.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); };
  return <>{can && <p>{out === undefined ? '나설 시간을 계산하고 있어요…' : out ? <>집에서 <b>{clock(out.getHours() * 3600 + out.getMinutes() * 60)}</b>에 나서면 20분 먼저 도착해요 <span className="small">(시간표 기준)</span></> : '이 시간에 맞는 대중교통 길을 찾지 못했어요.'}</p>}
    {!saved.home && <p className="small">집을 저장하면 나설 시간도 알려 드려요.</p>}<button onClick={file}><Icon n="cal" />휴대전화 달력에 넣기</button></>;
}
export function AppointmentForm({ h, id }: { h: Hospital | null; id: string | null }) {
  const { saved, update, back, matcher, say } = useApp(), old = saved.appointments.find(a => a.id === id);
  const pad = (n: number) => String(n).padStart(2, '0'), tm = new Date(Date.now() + 86400e3), d0 = old?.when ?? `${tm.getFullYear()}-${pad(tm.getMonth() + 1)}-${pad(tm.getDate())}T10:00`;
  const [hos, setHos] = useState<Hospital | null>(h), [q, setQ] = useState(''), [date, setDate] = useState(d0.slice(0, 10)), [time, setTime] = useState(d0.slice(11, 16)), [dep, setDep] = useState(old?.department ?? ''), [memo, setMemo] = useState(old?.memo ?? ''), [ok, setOk] = useState(old?.status === 'confirmed'), [err, setErr] = useState('');
  const found = useMemo(() => q.length > 1 && matcher ? matcher.search(q, 4) : [], [q]);
  const submit = (e: FormEvent) => { e.preventDefault(); if (!hos) return setErr('병원을 골라 주세요.'); if (!date || !time) return setErr('날짜와 시간을 골라 주세요.');
    const a: Appointment = { id: old?.id ?? crypto.randomUUID(), hospitalId: hos.id, hospital: hos.d, when: `${date}T${time}`, department: dep, memo, status: ok ? 'confirmed' : 'preparing' };
    update({ appointments: [...saved.appointments.filter(x => x.id !== a.id), a] }); void say('메모를 저장했어요.'); back(); };
  return <><Title>{old ? '예약 메모 고치기' : '예약 메모 적기'}</Title><form className="stack" onSubmit={submit}>
    {hos ? <div className="card"><h2>{hos.d}</h2><p>{hos.g} {hos.o}</p><button type="button" onClick={() => setHos(null)}>다른 병원으로</button></div> : <><label>병원 이름<input value={q} onChange={e => setQ(e.target.value)} autoComplete="off" /></label>{found.map(m => <HospitalButton key={m.hospital.id} h={m.hospital} onClick={() => setHos(m.hospital)} />)}</>}
    <label>날짜<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label><label>시간<input type="time" value={time} onChange={e => setTime(e.target.value)} /></label>
    <label>진료과 (안 적어도 돼요)<input value={dep} onChange={e => setDep(e.target.value)} /></label>
    <label>가져갈 것·메모<textarea value={memo} onChange={e => setMemo(e.target.value)} placeholder="예: 신분증, 드시는 약" /></label>
    <button type="button" aria-pressed={ok} onClick={() => setOk(!ok)}>{ok ? '✓ 병원에 전화로 확인했어요' : '아직 병원에 확인하지 않았어요'}</button>
    {err && <Note kind="err">{err}</Note>}<button className="primary" type="submit">저장</button></form></>;
}

export function Buses({ bus }: { bus: string | null }) {
  const { say } = useApp(), { err, busy, find } = useHere(), [stops, setStops] = useState<NearStop[]>([]), [stop, setStop] = useState<Place & { id?: string } | null>(null), [rows, setRows] = useState<Board[] | null>(null), [now, setNow] = useState<Live[] | null>(null), [all, setAll] = useState(false);
  const show = async (s: Place & { id?: string }) => { setStop(s); setRows(null); const id = s.id ?? (await near(s.lat, s.lon, 1))[0].id, [b, l] = await Promise.all([departures(id, new Date()), live(id)]); setRows(b); setNow(l);
    const want = bus ? b.filter(x => x.route === bus) : b.slice(0, 3), lv = bus ? l?.find(x => x.route === bus) : null;
    void say(lv ? `${bus}번이 약 ${lv.minutes}분 뒤에 와요.` : bus && !want.length ? `${s.name}에는 ${bus}번이 서지 않는 것으로 나와요. 다른 정류장을 골라 보세요.` : `${s.name} 정류장이에요. ${want.map(x => x.running ? `${x.route}번은 약 ${x.headwayMin || '여러 '}분마다 와요.` : `${x.route}번은 지금 다니지 않아요.`).join(' ')} 시간표 기준이고 실제 도착 시간은 정류장 안내판을 보세요.`); };
  useEffect(() => { void say(`${bus ? bus + '번 버스요. ' : ''}가까운 정류장을 찾으려면 초록색 단추를 누르세요.`); }, []);
  const list = rows && (bus && !all ? rows.filter(r => r.route === bus) : rows);
  return <><Title>{bus ? `${bus}번 버스 시간` : '버스 시간'}</Title>
    <button className="primary" disabled={busy} onClick={async () => { const p = await find(); if (p) { setStops(await near(p.lat, p.lon, 5)); setStop(null); } }}><Icon n="pin" />{busy ? '찾고 있어요' : '가까운 정류장 찾기'}</button>{err && <Note kind="err">{err}</Note>}
    {!stop && stops.map(s => <button key={s.id} className="left" onClick={() => void show(s)}><Icon n="bus" />{s.name} (직선 {Math.round(s.meters / 10) * 10}m)</button>)}
    {!stop && <PlaceSearch label="정류장 이름으로 찾기" onPick={p => void show(p)} />}
    {stop && <><h2>{stop.name}</h2>{!now && <Note kind="warn">실시간 조회 미연결 — 아래는 <b>시간표 기준</b>이에요. 실제로 오는 시간은 정류장 안내판을 보세요.</Note>}
      {!rows && <p role="status">찾고 있어요…</p>}{list && !list.length && <p>{bus ? `${bus}번은 이 정류장 자료에 없어요.` : '운행 자료가 없어요.'}</p>}
      {list?.map(r => { const l = now?.find(x => x.route === r.route); return <div className="card" key={r.route}><h2><span className="tag">{r.route}번</span> {r.toward} 쪽</h2>{l && <p><b>약 {l.minutes}분 뒤</b> ({l.stopsLeft} 정류장 전){l.lowFloor ? ' · 저상버스' : l.lowFloor === false ? ' · 일반버스' : ''}</p>}<p>{r.running ? r.headwayMin ? `약 ${r.headwayMin}분마다` : '하루 한두 번' : '지금은 다니지 않아요'} · 첫차 {clock(r.first)} · 막차 {clock(r.last)}</p></div>; })}
      {bus && !all && <button onClick={() => setAll(true)}>다른 버스도 보기</button>}<button onClick={() => { setStop(null); setRows(null); }}>다른 정류장</button></>}</>;
}

export function VoiceSetup() {
  const { saved, update, back, say, go } = useApp(), [p, setP] = useState<number | null>(null), [err, setErr] = useState('');
  useEffect(() => { void say('말로 쓰시려면 음성인식을 한 번 받아야 해요. 초록색 단추를 누르세요.'); }, []);
  const get = async () => { setErr(''); setP(0); try { await loadAsr(r => setP(Math.min(0.99, r))); update({ consent: { ...saved.consent, deviceModel: true } }); setP(1); void say('준비됐어요. 이제 말씀하실 수 있어요.'); } catch { setP(null); setErr('받지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.'); } };
  return <><Title>말로 쓰기 준비</Title>
    <div className="card pick"><h2>이 기기 안에서 알아듣기 (권장)</h2><p>처음 한 번 약 80MB를 받아요. 와이파이에서 받으시면 좋아요. 목소리는 이 기기 밖으로 나가지 않고, 저장하지도 않아요.</p>
      {!hasMic() ? <Note kind="err">이 브라우저에서는 마이크를 쓸 수 없어요.</Note> : p === null ? <button className="primary" onClick={() => void get()}><Icon n="mic" />{saved.consent.deviceModel ? '다시 준비하기' : '음성인식 받기'}</button> : <div role="status"><div className="level"><b style={{ width: `${Math.round(p * 100)}%` }} /></div><p>{p < 1 ? `받고 있어요… ${Math.round(p * 100)}%` : '준비됐어요'}</p></div>}
      {err && <Note kind="err">{err}</Note>}{saved.consent.deviceModel && <button className="primary" onClick={back}>말하러 가기</button>}</div>
    {hasBrowserSpeech() && <div className="card"><h2>브라우저 음성인식</h2><p>받을 것이 없지만, <b>목소리가 브라우저 회사(구글·애플 등)로 보내질 수 있어요.</b></p><button aria-pressed={saved.consent.browserSpeech} onClick={() => update({ consent: { ...saved.consent, browserSpeech: !saved.consent.browserSpeech } })}>{saved.consent.browserSpeech ? '✓ 쓰고 있어요 (누르면 끄기)' : '알고 쓰겠어요'}</button></div>}
    <button onClick={() => go({ n: 'type' })}><Icon n="pen" />말하지 않고 글자로 찾기</button></>;
}

export function Settings() {
  const { saved, update, go, say, home, setTrip } = useApp(), ui = saved.ui, [sure, setSure] = useState(false);
  const set = (p: Partial<typeof ui>) => update({ ui: { ...ui, ...p } }), pref = (p: Partial<typeof saved.prefs>) => update({ prefs: { ...saved.prefs, ...p } });
  const Choice = <T,>({ label, value, options, on }: { label: string; value: T; options: [string, T][]; on(v: T): void }) => <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="stack"><legend style={{ fontWeight: 700, marginBottom: 10 }}>{label}</legend><div className="row">{options.map(([t, v]) => <button key={t} aria-pressed={value === v} onClick={() => on(v)}>{t}</button>)}</div></fieldset>;
  return <><Title>설정</Title>
    <Choice label="글자 크기" value={ui.scale} options={[['보통', 1], ['크게', 1.2], ['아주 크게', 1.45]]} on={scale => set({ scale })} />
    <Choice label="화면 색" value={ui.contrast} options={[['편안한 색', false], ['또렷한 흑백', true]]} on={contrast => set({ contrast })} />
    <Choice label="읽어 주는 빠르기" value={ui.rate} options={[['아주 천천히', 0.65], ['천천히', 0.9], ['보통', 1.05]]} on={rate => { set({ rate }); setTimeout(() => void say('이 빠르기로 읽어 드릴게요.'), 50); }} />
    <Choice label="소리로 읽어 주기" value={ui.muted} options={[['켜기', false], ['끄기', true]]} on={muted => set({ muted })} />
    {!hasKorean() && <Note kind="warn">이 기기에 한국어 음성이 없으면 글자로만 안내해요. 기기 설정의 &lsquo;글자 읽어주기(TTS)&rsquo;에서 한국어를 받을 수 있어요.</Note>}
    <h2>길 찾기</h2>
    <Choice label="걷는 빠르기" value={saved.prefs.walkSpeed} options={[['천천히', 0.6], ['보통', 0.8], ['조금 빠르게', 1.05]]} on={walkSpeed => pref({ walkSpeed })} />
    <Choice label="모두 합쳐 걸을 수 있는 거리" value={saved.prefs.maxWalkM} options={[['500m', 500], ['1km', 1000], ['1.5km', 1500]]} on={maxWalkM => pref({ maxWalkM, maxContinuousWalkM: Math.min(1000, maxWalkM) })} />
    <Choice label="걷기를 줄이려고 더 써도 되는 시간" value={saved.prefs.maxExtraMin} options={[['15분', 15], ['30분', 30], ['60분', 60]]} on={maxExtraMin => pref({ maxExtraMin })} />
    <h2>연락처와 음성</h2>
    <label>보호자 전화번호<input type="tel" inputMode="tel" autoComplete="off" value={saved.guardianTel} onChange={e => update({ guardianTel: e.target.value })} /></label>
    <button onClick={() => go({ n: 'setHome' })}><Icon n="home" />집 위치 정하기</button><button onClick={() => go({ n: 'voice' })}><Icon n="mic" />말로 쓰기 준비</button><button onClick={() => go({ n: 'data' })}>자료 출처와 한계</button>
    <button className={sure ? 'danger' : ''} onClick={() => { if (!sure) return setSure(true); wipe(); setTrip(null); update(EMPTY); home(); }}>{sure ? '정말 모두 지우기' : '이 기기에 저장한 내용 모두 지우기'}</button></>;
}

function WhereAmI() {
  const { here, err, busy, find } = useHere(), { saved, say } = useApp(), [s, setS] = useState<NearStop | null>(null);
  const text = here && s ? `병원동행: 지금 ${s.name} 정류장 근처(직선 ${Math.round(s.meters)}m)에 있어요. 위도 ${here.lat.toFixed(5)}, 경도 ${here.lon.toFixed(5)}, 오차 약 ${Math.round(here.acc)}m` : '';
  return <div className="stack"><button disabled={busy} onClick={async () => { const p = await find(); if (p) { const n = (await near(p.lat, p.lon, 1))[0]; setS(n); void say(`지금 ${n.name} 정류장 근처예요.`); } }}><Icon n="pin" />{busy ? '찾고 있어요' : '여기가 어디예요?'}</button>{err && <Note kind="err">{err}</Note>}
    {text && <div className="card" role="status"><p><b>{s!.name}</b> 정류장 근처예요.</p><p className="small">위도 {here!.lat.toFixed(5)}, 경도 {here!.lon.toFixed(5)} (오차 약 {Math.round(here!.acc)}m)</p><a className="btn" href={`sms:${saved.guardianTel.replace(/[^\d+]/g, '')}?body=${encodeURIComponent(text)}`}>이 위치를 문자로 쓰기</a><p className="small">문자 앱이 열리고, 직접 &lsquo;보내기&rsquo;를 눌러야 보내져요.</p></div>}</div>;
}
export function Emergency() {
  const { say, saved, home } = useApp();
  useEffect(() => { void say('위급하면 빨간색 119 단추를 누르세요. 주변 사람에게도 큰 소리로 도움을 청하세요.'); }, []);
  return <><Title>위급하면 119에 전화하세요</Title><a className="btn danger" style={{ minHeight: 140, fontSize: '1.8rem' }} href="tel:119"><Icon n="phone" size={56} />119 전화하기</a>
    <p>누르면 전화 화면이 열려요. 이 앱이 저절로 전화하지는 않아요.</p>{saved.guardianTel && <a className="btn" href={tel(saved.guardianTel)}><Icon n="phone" />보호자에게 전화</a>}<WhereAmI /><button onClick={home}>괜찮아요, 첫 화면으로</button></>;
}
export function Help() {
  const { say, go, saved, trip } = useApp();
  useEffect(() => { void say('도움 화면이에요. 위급하면 빨간색 119 단추를 누르세요. 길을 잃었으면 여기가 어디예요를 누르세요.'); }, []);
  return <><Title>무엇을 도와드릴까요?</Title><a className="btn danger" href="tel:119"><Icon n="phone" />119 전화하기</a>{saved.guardianTel ? <a className="btn" href={tel(saved.guardianTel)}><Icon n="phone" />보호자에게 전화</a> : <button onClick={() => go({ n: 'settings' })}>보호자 전화번호 적어 두기</button>}
    <WhereAmI />{trip && <button className="primary" onClick={() => go({ n: 'guide' })}>가던 길 이어서 보기</button>}
    <details open><summary>이렇게 말해 보세요</summary><ul><li>&ldquo;경북대병원 가고 싶어&rdquo;</li><li>&ldquo;영남대병원에 전화하고 싶어&rdquo;</li><li>&ldquo;무릎이 아파서 정형외과 가려고&rdquo;</li><li>&ldquo;집에 데려다줘&rdquo;</li><li>&ldquo;623번 버스 언제 와?&rdquo;</li><li>&ldquo;다시 말해 줘&rdquo;, &ldquo;천천히 말해 줘&rdquo;</li></ul></details><button onClick={() => go({ n: 'data' })}>자료 출처와 한계</button></>;
}
export function DataInfo() {
  const [m, setM] = useState<{ built_at: string; counts: Record<string, number>; sources: { id: string; name: string; provider: string; url: string; license: string; base_date: string }[] } | null>(null);
  useEffect(() => { fetch(BASE + 'data/meta.json').then(r => r.json()).then(setM).catch(() => {}); }, []);
  return <><Title>자료 출처와 한계</Title><Note kind="warn">버스와 지하철 시간은 공개 시간표로 계산해요. 실시간 도착, 도로 공사, 엘리베이터 고장은 알 수 없어요.</Note>
    <ul><li>대구광역시만 안내해요.</li><li>역 엘리베이터 길은 공식 자료의 글을 이어 만든 것이고 현장 조사는 하지 않았어요.</li><li>저상버스 정보는 공개 시간표에 없어서 표시하지 못해요.</li><li>인도·경사로가 있는지 모르는 길은 &lsquo;확인되지 않음&rsquo;으로 알려요.</li><li>병 진단이나 진료과 추천은 하지 않아요.</li></ul>
    {m && <><p>자료를 만든 날: {m.built_at.slice(0, 10)}. 병원 {m.counts.hospitals.toLocaleString()}곳, 버스 정류소 {m.counts.bus_stops.toLocaleString()}곳, 역 {m.counts.stations}곳</p><details><summary>자료 {m.sources.length}가지 보기</summary><ul>{m.sources.map(s => <li key={s.id} className="small"><a href={s.url} target="_blank" rel="noopener noreferrer">{s.name}</a> — {s.provider}, 기준일 {s.base_date}, {s.license}</li>)}</ul></details></>}
    <p className="small">보행길·지도: © OpenStreetMap 기여자(ODbL). 병원: 건강보험심사평가원. 이 앱은 자료를 제공한 기관이 만들거나 보증한 것이 아니에요.</p><p className="small" lang="en">Elevation: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.</p></>;
}
