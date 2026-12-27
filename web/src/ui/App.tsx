import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BASE, hasBrowserSpeech, hasMic, listen, liveReady, loadAsr, routes, type Ear, type EarState } from '../api';
import * as speech from '../lib/speech';
import { load, save, type Saved } from '../lib/store';
import { HospitalMatcher, type Hospital } from '../nlu/hospitals';
import { understand, type Understanding } from '../nlu/intent';
import { Guide } from './Guide';
import { C, Icon, Note, type Ctx, type Purpose, type Screen, type Trip } from './kit';
import * as S from './screens';
import { Routes } from './Routes';

const TRIP = 'hospital-companion/trip';
const loadTrip = (): Trip | null => { try { const t = JSON.parse(sessionStorage.getItem(TRIP) ?? 'null'); return t && Date.now() - t.startedAt < 6 * 3600e3 ? t : null; } catch { return null; } };

export function App() {
  const [saved, setSaved] = useState<Saved>(load);
  const [stack, setStack] = useState<Screen[]>([{ n: 'home' }]);
  const [trip, setTripState] = useState<Trip | null>(loadTrip);
  const [data, setData] = useState<{ hospitals: Hospital[]; departments: string[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [ear, setEar] = useState<EarState | null>(null), [level, setLevel] = useState(0);
  const [notice, setNotice] = useState<string | null>(null), [talking, setTalking] = useState(false);
  const earRef = useRef<Ear | null>(null), handler = useRef<((u: Understanding) => boolean) | null>(null), byVoice = useRef(false), misses = useRef(0);
  const savedRef = useRef(saved); savedRef.current = saved;
  const matcher = useMemo(() => data ? new HospitalMatcher(data.hospitals) : null, [data]);
  const top = stack[stack.length - 1];

  useEffect(() => { fetch(BASE + 'data/hospitals.json').then(r => { if (!r.ok) throw 0; return r.json(); }).then(setData).catch(() => setFailed(true)); void liveReady; }, []);
  useEffect(() => { save(saved); speech.setRate(saved.ui.rate); speech.setMuted(saved.ui.muted); document.documentElement.style.setProperty('--s', String(saved.ui.scale)); document.documentElement.dataset.contrast = saved.ui.contrast ? 'high' : ''; }, [saved]);
  useEffect(() => speech.onSpeaking(setTalking), []);
  useEffect(() => { if (saved.consent.deviceModel) void loadAsr().catch(() => {}); }, [saved.consent.deviceModel]);
  const stopEar = useCallback(() => { earRef.current?.cancel(); earRef.current = null; setEar(null); }, []);

  // 휴대전화의 '뒤로' 단추도 앱 안에서 한 화면씩 돌아가게 한다
  useEffect(() => { const f = () => { stopEar(); speech.stop(); setNotice(null); setStack(s => s.length > 1 ? s.slice(0, -1) : s); }; addEventListener('popstate', f); return () => removeEventListener('popstate', f); }, []);
  const go = useCallback((s: Screen) => { stopEar(); setNotice(null); history.pushState(null, ''); setStack(x => [...x, s]); }, []);
  const replace = useCallback((s: Screen) => { stopEar(); setNotice(null); setStack(x => [...x.slice(0, -1), s]); }, []);
  const home = useCallback(() => { stopEar(); setNotice(null); setStack([{ n: 'home' }]); }, []);
  const setTrip = useCallback((t: Trip | null) => { setTripState(t); try { if (t) sessionStorage.setItem(TRIP, JSON.stringify(t)); else sessionStorage.removeItem(TRIP); } catch { /* 저장이 막힌 브라우저 */ } }, []);
  const update = useCallback((p: Partial<Saved>) => setSaved(s => ({ ...s, ...p })), []);

  const heard = useCallback((text: string) => {
    if (!matcher) return;
    const u = understand(text, matcher, routes), s = savedRef.current;
    const then: Purpose = u.intent === 'call_hospital' ? 'call' : u.intent === 'book_hospital' ? 'book' : u.intent === 'hospital_hours' ? 'hours' : 'go';
    if (u.intent === 'emergency') return go({ n: 'emergency' });
    if (handler.current?.(u)) { misses.current = 0; return; }
    misses.current = u.intent === 'unknown' ? misses.current + 1 : 0;
    switch (u.intent) {
      case 'repeat': void speech.repeat(); return;
      case 'slower': { const rate = Math.max(0.6, s.ui.rate - 0.15); speech.setRate(rate); update({ ui: { ...s.ui, rate } }); void speech.repeat(); return; }
      case 'stop_speech': speech.stop(); return;
      case 'help': return go({ n: 'help' });
      case 'favorites': return go({ n: 'favorites' });
      case 'bus_when': return go({ n: 'buses', bus: u.bus });
      case 'go_home': return s.home ? go({ n: 'origin', to: s.home, hid: null }) : go({ n: 'setHome' });
      case 'find_department': return u.department ? go({ n: 'dept', dept: u.department }) : go({ n: 'type' });
      case 'go_hospital': case 'call_hospital': case 'book_hospital': case 'hospital_hours':
        if (u.sure) return go({ n: 'hospital', h: u.hospitals[0].hospital, then });
        if (u.hospitals.length) return go({ n: 'pick', matches: u.hospitals, text, then });
        if (s.favorites.length && then === 'go') return go({ n: 'favorites' });
        break;
    }
    setNotice(text ? `"${text}"로 들었어요. 무슨 뜻인지 잘 모르겠어요.` : '말씀이 들리지 않았어요.');
    void speech.say(misses.current >= 2 ? '잘 듣지 못했어요. 글자로 찾기를 누르셔도 돼요.' : '잘 듣지 못했어요. 병원 이름을 천천히 다시 말씀해 주세요.', { remember: false });
  }, [matcher]);

  const mic = useCallback(() => {
    if (earRef.current) { earRef.current.stop(); return; }
    const c = savedRef.current.consent, mode = c.deviceModel && hasMic() ? 'device' : c.browserSpeech && hasBrowserSpeech() ? 'browser' : null;
    if (!mode) return go({ n: 'voice' });
    speech.stop(); setNotice(null); byVoice.current = true;
    setEar('starting'); const e = listen(mode, x => { if (earRef.current === e) setEar(x); }, setLevel); earRef.current = e; // 상태 알림은 e가 정해진 뒤에만 온다
    e.text.then(t => { if (earRef.current !== e) return; earRef.current = null; setEar(null); heard(t); }, err => {
      if (earRef.current !== e) return; earRef.current = null; setEar(null);
      const denied = /NotAllowed|not-allowed|Permission/i.test(String(err));
      const m = denied ? '마이크 사용이 막혀 있어요. 브라우저 설정에서 허용하거나, 글자로 찾아 주세요.' : '음성인식을 쓸 수 없어요. 글자로 찾아 주세요.';
      setNotice(m); void speech.say(m, { remember: false });
    });
  }, [heard]);
  /** 말로 시작한 분에게는 질문을 읽은 뒤 바로 듣기를 켠다. 단추만으로도 똑같이 진행할 수 있다. */
  const ask = useCallback((t: string) => { const auto = byVoice.current; void speech.say(t).then(() => { if (auto && speech.lastSaid() === t && !earRef.current && document.visibilityState === 'visible') mic(); }); }, [mic]);

  const ctx: Ctx = { saved, update, go, back: () => history.back(), home, replace, say: t => speech.say(t), ask, mic, hospitals: data?.hospitals ?? [], departments: data?.departments ?? [], matcher, trip, setTrip, onVoice: f => { handler.current = f; } };
  const key = stack.length + top.n;
  return <C.Provider value={ctx}><div className="app" onPointerDown={e => { if (!(e.target as Element).closest('[data-mic]')) byVoice.current = false; }}>
    {top.n !== 'home' && <nav className="top" aria-label="이동"><button onClick={() => history.back()}><Icon n="back" size={28} />뒤로</button>
      <button data-mic onClick={mic} className={ear ? 'danger' : 'primary'}><Icon n={ear ? 'stop' : 'mic'} size={28} />{ear ? '다 말했어요' : '말하기'}</button></nav>}
    <main key={key}>
      {failed && <Note kind="err">병원 자료를 불러오지 못했어요. 인터넷 연결을 확인하고 다시 열어 주세요.</Note>}
      <div role="status" aria-live="polite">{ear && top.n !== 'home' && <EarBox ear={ear} level={level} />}{notice && <Note kind="warn">{notice}</Note>}</div>
      {top.n === 'home' && <S.Home ear={ear} level={level} />}
      {top.n === 'type' && <S.TypeSearch />}
      {top.n === 'pick' && <S.Pick {...top} />}
      {top.n === 'hospital' && <S.HospitalCard {...top} />}
      {top.n === 'dept' && <S.Dept {...top} />}
      {top.n === 'origin' && <S.Origin {...top} />}
      {top.n === 'routes' && <Routes {...top} />}
      {top.n === 'guide' && <Guide />}
      {top.n === 'favorites' && <S.Favorites />}
      {top.n === 'appts' && <S.Appointments />}
      {top.n === 'appt' && <S.AppointmentForm {...top} />}
      {top.n === 'setHome' && <S.SetHome />}
      {top.n === 'settings' && <S.Settings />}
      {top.n === 'voice' && <S.VoiceSetup />}
      {top.n === 'emergency' && <S.Emergency />}
      {top.n === 'help' && <S.Help />}
      {top.n === 'data' && <S.DataInfo />}
      {top.n === 'buses' && <S.Buses {...top} />}
    </main>
    <nav className="dock" aria-label="도움"><button onClick={() => top.n === 'help' ? home() : go({ n: 'help' })}><Icon n={top.n === 'help' ? 'home' : 'help'} size={28} />{top.n === 'help' ? '첫 화면' : '도움'}</button>
      <button onClick={() => talking ? speech.stop() : void speech.repeat()}><Icon n={talking ? 'stop' : 'again'} size={28} />{talking ? '그만 듣기' : '다시 듣기'}</button></nav>
  </div></C.Provider>;
}
export function EarBox({ ear, level }: { ear: EarState; level: number }) {
  return <div className="card pick"><h2>{ear === 'starting' ? '마이크를 켜고 있어요' : ear === 'listening' ? '듣고 있어요. 천천히 말씀하세요' : '말씀을 알아보고 있어요'}</h2><div className="level" aria-hidden="true"><b style={{ width: `${ear === 'thinking' ? 100 : Math.round(level * 100)}%` }} /></div></div>;
}
