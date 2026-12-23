import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { live, type Live } from '../api';
import { haversine } from '../engine/walk';
import { about, toSteps } from '../lib/guide';
import { OffRoute, remainingStops, type Fix } from '../lib/track';
import { Icon, Note, tel, Title, useApp, useVoice } from './kit';

const MapView = lazy(() => import('./MapView'));

export function Guide() {
  const app = useApp(), { trip, setTrip, say, saved, update, go, home } = app;
  const steps = useMemo(() => trip ? toSteps(trip.it, trip.to.name) : [], [trip?.it]);
  const i = Math.min(trip?.step ?? 0, Math.max(0, steps.length - 1)), s = steps[i];
  const [fix, setFix] = useState<Fix | null>(null), [gpsErr, setGpsErr] = useState(''), [map, setMap] = useState(false), [off, setOff] = useState(false), [passed, setPassed] = useState(0), [known, setKnown] = useState(false), [broken, setBroken] = useState(false), [arr, setArr] = useState<Live[] | null>(null);
  const track = useRef(new OffRoute()), told = useRef(''), gps = saved.consent.location;
  const subway = s?.leg?.kind === 'subway' && s.kind === 'ride';

  useEffect(() => { track.current.reset(); told.current = ''; setOff(false); setPassed(0); setKnown(false); setBroken(false); if (s) void say(s.speech); }, [i, trip?.startedAt]);
  useEffect(() => { // 안내 중에는 화면이 꺼지지 않게 한다(지원하는 기기만)
    let lock: { release(): Promise<void> } | null = null, on = true;
    const get = () => { if (document.visibilityState === 'visible') void (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen').then(l => { if (on) lock = l; else void l.release(); }).catch(() => {}); };
    get(); document.addEventListener('visibilitychange', get);
    return () => { on = false; document.removeEventListener('visibilitychange', get); void lock?.release().catch(() => {}); };
  }, []);
  useEffect(() => {
    if (!gps || !navigator.geolocation || !trip) return;
    const id = navigator.geolocation.watchPosition(p => { setGpsErr(''); setFix({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() }); }, () => setGpsErr('위치를 확인하지 못하고 있어요. 안내 글을 보고 가 주세요.'), { enableHighAccuracy: true, maximumAge: 5000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [gps, !!trip]);
  useEffect(() => {
    if (!fix || !s) return;
    const once = (k: string, t: string) => { if (told.current !== k) { told.current = k; void say(t); } };
    if (s.kind === 'walk' && s.leg?.kind === 'walk') {
      const r = track.current.update(fix, s.leg.walk.path);
      if (r === 'off') { setOff(true); once('off', '안내한 길에서 벗어난 것 같아요. 잠시 멈추고 화면을 확인하세요.'); } else if (r === 'ok') setOff(false);
    } else if (s.kind === 'ride' && !subway) {
      const r = remainingStops(fix, s.stops, passed), left = s.stops.length - 1 - r.passed; setPassed(r.passed); setKnown(r.known);
      if (r.known && left === 1) once('one', `다음에 내리세요. ${s.target!.name}입니다. 벨을 눌러 주세요.`);
      if (r.known && left === 0) once('now', `${s.target!.name}입니다. 지금 내리세요. 차가 완전히 멈춘 뒤에 일어나세요.`);
    }
  }, [fix]);
  useEffect(() => { setArr(null); if (s?.kind !== 'board' || s.leg?.kind !== 'bus') return; let on = true; const f = () => void live(s.target!.id).then(v => on && setArr(v)); f(); const t = setInterval(f, 30000); return () => { on = false; clearInterval(t); }; }, [i]);

  const next = () => {
    if (!trip) return;
    if (i >= steps.length - 1) { const back = trip.to; setTrip(null); if (trip.hid && saved.home) go({ n: 'routes', from: back, to: saved.home, hid: null }); else if (trip.hid) go({ n: 'setHome' }); else home(); return; }
    setTrip({ ...trip, step: i + 1 });
  };
  const reroute = (busOnly = false) => trip && go({ n: 'origin', to: trip.to, hid: trip.hid, busOnly });
  useVoice(u => {
    if (!s) return false;
    const t = u.text.replace(/\s/g, '');
    if (/내렸|탔|도착|다왔|왔어/.test(t) || u.intent === 'boarded' || u.intent === 'arrived') { next(); return true; }
    if (/이전|앞안내/.test(t) && trip && i > 0) { setTrip({ ...trip, step: i - 1 }); return true; }
    if (u.intent === 'where_alight') { const r = steps.slice(i).find(x => x.kind === 'ride'); void say(r ? r.title : s.speech); return true; }
    if (u.intent === 'lost') { go({ n: 'help' }); return true; }
    if (/고장|멈춰|안움직/.test(t)) { setBroken(true); return true; }
    if (u.intent === 'yes') { void say(s.speech); return true; }
    return false;
  });
  if (!trip || !s) return <><Title>가고 있는 길이 없어요</Title><button className="primary" onClick={home}>첫 화면으로</button></>;

  const legI = trip.it.legs.indexOf(s.leg!), phone = (() => { for (const l of [s.leg, trip.it.legs[legI - 1], trip.it.legs[legI + 1]]) if (l?.kind === 'walk') { const p = l.exitTo ?? l.exitFrom; if (p?.tel) return p; } return null; })();
  const lift = s.warn.some(w => w.includes('엘리베이터')), left = s.stops.length - 1 - passed, dist = fix && s.target && s.kind === 'walk' ? haversine(fix.lat, fix.lon, s.target.lat, s.target.lon) : null;
  const isLast = i === steps.length - 1;
  return <>
    <div className="progress" role="img" aria-label={`전체 ${steps.length}단계 가운데 ${i + 1}번째`}>{steps.map((_, k) => <i key={k} className={k < i ? 'done' : k === i ? 'cur' : ''} />)}</div>
    <section className="now" key={i}><Title>{s.title}</Title>
      {s.kind === 'ride' && known ? <p><span className="big">{left > 0 ? `${left} 정류장` : '지금'}</span> {left > 0 ? '남았어요' : '내리세요'}</p> : <p><span className="big">{s.big}</span> {s.bigNote}</p>}
      {dist !== null && fix!.acc < 80 && <p role="status">{dist < 40 ? <b>거의 다 왔어요</b> : `직선으로 약 ${about(dist)} 남았어요`}</p>}
      {arr && s.leg?.kind === 'bus' && s.leg.options.map(o => arr.find(a => a.route === o.route)).filter((a): a is Live => !!a).map(a => <p key={a.route}><b>{a.route}번 약 {a.minutes}분 뒤</b>{a.lowFloor ? ' · 저상버스' : a.lowFloor === false ? ' · 계단 있는 일반버스' : ''}</p>)}
      <ul>{s.lines.map(l => <li key={l}>{l}</li>)}</ul></section>
    {off && <Note kind="err">안내한 길에서 벗어난 것 같아요.<button style={{ marginTop: 12 }} onClick={() => reroute()}>지금 있는 곳에서 다시 찾기</button></Note>}
    <button className="primary" style={{ minHeight: 88, fontSize: '1.3rem' }} onClick={next}>{isLast ? trip.hid ? '집으로 가는 길 찾기' : '안내 마치기' : s.action}</button>
    {s.warn.map(w => <Note key={w} kind="warn">{w}</Note>)}
    <div className="row"><button disabled={i === 0} onClick={() => setTrip({ ...trip, step: i - 1 })}>이전 안내</button><button onClick={() => { const rate = Math.max(0.6, saved.ui.rate - 0.15); update({ ui: { ...saved.ui, rate } }); setTimeout(() => void say(s.speech), 60); }}>천천히 듣기</button></div>
    {(s.leg?.kind === 'walk' || s.kind === 'board') && <button onClick={() => setMap(!map)}><Icon n="pin" />{map ? '지도 닫기' : '지도 보기'}</button>}
    {map && s.leg && <><Suspense fallback={<p>지도를 여는 중이에요</p>}><MapView leg={s.leg} fix={gps ? fix : null} dest={trip.to} /></Suspense><p className="small">지도 그림은 OpenStreetMap에서 받아요. 보고 있는 지역이 그 서버에 알려질 수 있어요.</p></>}
    {!gps ? <button onClick={() => update({ consent: { ...saved.consent, location: true } })}>내 위치로 함께 확인하기</button> : gpsErr ? <Note kind="warn">{gpsErr}</Note> : null}
    {lift && !broken && <button onClick={() => { setBroken(true); void say('역무실에 전화하거나, 버스만 타는 길로 다시 찾을 수 있어요.'); }}>엘리베이터가 멈춰 있어요</button>}
    {broken && <div className="card pick"><h2>이렇게 하실 수 있어요</h2>{phone && <a className="btn primary" href={tel(phone.tel)}><Icon n="phone" />{phone.station}역 역무실에 전화</a>}<button onClick={() => reroute(true)}><Icon n="bus" />버스만 타는 길로 다시 찾기</button><p>계단으로 가라고 저절로 바꾸지 않아요.</p></div>}
    {!broken && phone && s.kind !== 'ride' && <a className="btn" href={tel(phone.tel)}><Icon n="phone" />{phone.station}역에 도움 요청 전화</a>}
    {s.kind !== 'arrive' && <button onClick={() => reroute()}>{s.kind === 'ride' ? '지나쳤어요 · 잘못 탔어요' : '다른 길로 다시 찾기'}</button>}
    <button onClick={() => { setTrip(null); home(); }}>안내 그만하기</button>
  </>;
}
