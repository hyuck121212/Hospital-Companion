import type { AccessInfo, Itinerary, Leg, StationPoint, StopRef } from '../engine/types';

export interface Step {
  kind: 'walk' | 'board' | 'ride' | 'transfer' | 'arrive';
  /** 화면에 한 문장만 */
  title: string;
  /** 가장 크게 보여 줄 것(버스 번호·출입구) */
  big: string; bigNote: string;
  lines: string[];
  warn: string[];
  speech: string;
  action: string;
  target: StopRef | null;
  stops: StopRef[];
  leg: Leg | null;
}
export const clock = (s: number) => { const m = Math.floor(s / 60) % 1440, h = Math.floor(m / 60); return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}시${m % 60 ? ` ${m % 60}분` : ''}`; };
export const about = (m: number) => m < 100 ? `${Math.max(10, Math.round(m / 10) * 10)}m` : `${(Math.round(m / 50) * 50).toLocaleString()}m`;
/** 첫차까지 오래 기다려야 하면 지금 나서지 않고 나중에 나서도 되는 시간(초). 정류장에서 5분은 여유로 둔다. 30분 미만이면 0. */
export function canWait(it: Itinerary): number {
  const r = it.legs.find(l => l.kind === 'bus' || l.kind === 'subway');
  const s = r && (r.kind === 'bus' || r.kind === 'subway') ? r.waitSeconds - 300 : 0;
  return s >= 1800 ? Math.floor(s / 300) * 300 : 0;
}
export const spokenMeters = (m: number) => about(m).replace('m', '미터').replace(',', '');
const total = (w: { meters: number; snapMeters: number; insideMeters: number }) => w.meters + w.snapMeters + w.insideMeters;
const floor = (l: string) => { const b = l.startsWith('B'), n = l.replace(/\D/g, ''); return `${b ? '지하 ' : ''}${n}층`; };
const jong = (w: string) => { const c = w.charCodeAt(w.length - 1) - 0xac00; return c >= 0 && c < 11172 ? c % 28 : -1; };
export const ro = (w: string) => w + (jong(w) > 0 && jong(w) !== 8 ? '으로' : '로');
export const eul = (w: string) => w + (jong(w) > 0 ? '을' : '를');

/** 공식 승강기 상세위치 → 쉬운 문장. 원문에 있는 층과 위치만 쓴다. */
export function elevatorText(detail: string): string | null {
  const m = [...detail.matchAll(/\((B?\d)F?\)([^(]*)/g)];
  if (m.length < 2) return null;
  const place = m[0][2].replace(/(\d)번출입구/g, '$1번 출입구 ').replace(/사이/, ' 사이').replace(/\s+/g, ' ').trim();
  return `${floor(m[0][1])}${place ? ` ${place}` : ''} 쪽 엘리베이터 → ${floor(m[m.length - 1][1])}`;
}
function accessLines(info: AccessInfo | undefined, reverse: boolean): string[] {
  if (!info) return [];
  if (info.status === 'unverified') return ['계단 없는 길인지 확인되지 않았어요. 역무실에 먼저 물어보세요.'];
  const steps = info.steps.map(s => {
    if (!reverse) return elevatorText(s) ?? (/승강기현황/.test(s) ? '승강장으로 가는 엘리베이터' : null);
    const m = [...s.matchAll(/\((B?\d)F?\)/g)];
    return m.length > 1 ? `엘리베이터로 ${ro(floor(m[0][1]))}` : /승강기현황/.test(s) ? '승강장에서 엘리베이터로 대합실까지' : null;
  }).filter((x): x is string => !!x);
  if (reverse) steps.reverse();
  return steps;
}
const ELEV = '엘리베이터가 지금 움직이는지는 확인되지 않았어요.';
const exitName = (p?: StationPoint) => p?.exit ? `${p.exit}번 출입구` : '';

export function toSteps(it: Itinerary, dest: string): Step[] {
  const out: Step[] = [];
  const base = { big: '', bigNote: '', lines: [] as string[], warn: [] as string[], stops: [] as StopRef[], target: null as StopRef | null, leg: null as Leg | null };
  it.legs.forEach((l, i) => {
    const last = i === it.legs.length - 1, next = it.legs[i + 1];
    if (l.kind === 'walk') {
      const m = total(l.walk), lines = [`걷는 거리 약 ${about(m)}`, `걷는 시간 약 ${Math.max(1, Math.round(l.seconds / 60))}분`], warn: string[] = [];
      if (l.walk.crossings) lines.push(`횡단보도 ${l.walk.crossings}곳 이상`);
      if (l.walk.maxSlopePct >= 5) lines.push('오르막이 있을 수 있어요(지형 자료 추정)');
      if (l.walk.stairs) warn.push(`계단 ${l.walk.stairs}곳이 있어요.`);
      if (l.walk.unknownSidewalkM > 60) warn.push('인도가 있는지 확인되지 않은 길이 있어요.');
      lines.push(...accessLines(l.accessFrom, true), ...accessLines(l.access, false));
      if (l.access || l.accessFrom) warn.push(ELEV);
      const to: StopRef | null = next && (next.kind === 'bus' || next.kind === 'subway') ? next.from : null;
      const goal = last ? dest : l.exitTo ? `${l.exitTo.station}역` : l.to;
      const from = l.exitFrom ? `${exitName(l.exitFrom)}로 나와서 ` : '';
      out.push({ ...base, kind: 'walk', leg: l, target: to, title: `${from}${last ? ro(dest) : ro(goal + (l.exitTo ? '' : ' 정류장'))} 걸어가세요`,
        big: l.exitTo ? exitName(l.exitTo) : last && l.exitFrom ? exitName(l.exitFrom) : about(m), bigNote: l.exitTo ? `${l.exitTo.station}역으로 들어가는 곳` : last && l.exitFrom ? '나가는 곳' : '걸어요', lines, warn,
        speech: `${from}${last ? ro(dest) : ro(goal + (l.exitTo ? ` ${exitName(l.exitTo)}` : ' 정류장'))} 걸어가세요. 약 ${spokenMeters(m)}입니다.${warn.some(w => w.includes('계단')) ? ' 계단이 있습니다.' : ''} 길을 건널 때는 신호를 꼭 확인하세요.`, action: last ? '병원에 도착했어요' : '도착했어요' });
    } else if (l.kind === 'transfer') {
      out.push({ ...base, kind: 'transfer', leg: l, title: `${l.station}역에서 ${l.toLine}호선으로 갈아타세요`, big: `${l.toLine}호선`, bigNote: '갈아타는 곳', lines: accessLines(l.access, false), warn: [ELEV, '역 안에서 걷는 거리는 추정한 값이에요.'],
        speech: `${l.station}역에서 ${l.toLine}호선으로 갈아타세요. 엘리베이터 표시를 따라가세요. 어려우면 역무원에게 물어보세요.`, action: '승강장에 왔어요' });
    } else if (l.kind === 'bus') {
      const nums = l.options.map(o => o.route), first = l.options[0], main = nums.slice(0, 3);
      out.push({ ...base, kind: 'board', leg: l, target: l.from, title: `${main.join('번 또는 ')}번 버스를 타세요`, big: main.join(' · '), bigNote: '버스 번호',
        lines: [`타는 곳: ${l.from.name}`, `가는 방향: ${first.toward} 쪽`, l.waitSeconds > 1200 && first.headwayMin === 0 ? `${clock(l.depart)}쯤 와요` : `기다림: 길면 약 ${Math.max(1, Math.round(l.maxWaitSeconds / 60))}분`, `마지막 차: ${clock(l.lastDeparture)}쯤`],
        warn: ['시간표로 계산했어요. 실제로 오는 시간은 정류장 안내판을 보세요.', '저상버스인지는 확인되지 않았어요.'],
        speech: `${l.from.name} 정류장에서 ${main.map(sayRoute).join(' 또는 ')} 버스를 타세요. ${first.toward} 방향입니다. 버스 앞의 번호를 확인하고, 타시면 탔어요 단추를 눌러 주세요.`, action: '탔어요' });
      out.push(ride(l.stops, l.to, l, `${main[0]}번 버스`));
    } else {
      const alt = `${l.line}호선`;
      out.push({ ...base, kind: 'board', leg: l, target: l.from, title: `${alt} ${l.toward} 방향을 타세요`, big: alt, bigNote: `${l.toward} 방향`,
        lines: [`타는 곳: ${l.from.name}역`, `시간표 출발: ${clock(l.depart)}`, `마지막 차: ${clock(l.lastDeparture)}`], warn: ['공사 시간표 기준이에요. 역 안내판을 확인하세요.'],
        speech: `${l.from.name}역에서 ${l.line}호선 ${l.toward} 방향 열차를 타세요. 타시면 탔어요 단추를 눌러 주세요.`, action: '탔어요' });
      out.push(ride(l.stops, l.to, l, alt));
    }
  });
  out.push({ ...base, kind: 'arrive', title: `${dest}에 도착했어요`, big: '도착', bigNote: dest, lines: ['정문이나 안내 데스크에서 접수하는 곳을 물어보세요.'], warn: ['병원 입구 위치는 병원 표지판을 따라 주세요.'], speech: `${dest}에 도착했습니다. 수고하셨습니다.`, action: '집으로 가기' });
  return out;
}
function ride(stops: StopRef[], to: StopRef, leg: Leg, name: string): Step {
  const n = stops.length - 1, prev = n > 1 ? stops[n - 1].name : null, unit = leg.kind === 'subway' ? '역' : '정류장', place = leg.kind === 'subway' ? `${to.name}역` : to.name;
  return { kind: 'ride', leg, title: `${place}에서 내리세요`, big: `${n}번째`, bigNote: `${unit}에서 내려요`, target: to, stops, warn: leg.kind === 'bus' ? ['버스 안 안내방송과 전광판을 함께 확인하세요.'] : ['지하에서는 위치를 알 수 없어요. 안내방송을 들어 주세요.'],
    lines: [`내리는 곳: ${place}`, ...(prev ? [`바로 앞 ${unit}: ${prev}`] : []), `걸리는 시간 약 ${Math.max(1, Math.round(((leg as { arrive: number }).arrive - (leg as { depart: number }).depart) / 60))}분`],
    speech: `${name}를 타고 ${n} ${unit}을 갑니다. ${place}에서 내리세요.${prev ? ` ${prev} 다음입니다.` : ''} 내리시면 내렸어요 단추를 눌러 주세요.`, action: '내렸어요' };
}
export const sayRoute = (r: string) => r.replace(/-(\d)/, ' 다시 $1') + '번';
