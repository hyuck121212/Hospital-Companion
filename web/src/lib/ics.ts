import type { Appointment } from './store';
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/[,;]/g, m => '\\' + m).replace(/\r?\n/g, '\\n');
const local = (d: Date) => `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}00`;
const p = (n: number) => String(n).padStart(2, '0');
/** 휴대전화 달력으로 내보내기. 알림은 달력 앱이 울리므로 이 앱이 꺼져 있어도 된다. */
export function toICS(a: Appointment, address: string, leaveBeforeMin: number | null): string {
  const s = new Date(a.when), e = new Date(s.getTime() + 3600e3);
  const alarm = (min: number, text: string) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(text)}`, `TRIGGER:-PT${min}M`, 'END:VALARM'];
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hospital Companion//KO', 'BEGIN:VTIMEZONE', 'TZID:Asia/Seoul', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'END:STANDARD', 'END:VTIMEZONE',
    'BEGIN:VEVENT', `UID:${a.id}@hospital-companion`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}`, `DTSTART;TZID=Asia/Seoul:${local(s)}`, `DTEND;TZID=Asia/Seoul:${local(e)}`,
    `SUMMARY:${esc(a.hospital + (a.department ? ` ${a.department}` : ''))}`, `LOCATION:${esc(address)}`, `DESCRIPTION:${esc((a.status === 'confirmed' ? '본인이 확인한 예약' : '아직 확정되지 않은 예약 준비 메모') + (a.memo ? `\n${a.memo}` : ''))}`,
    ...alarm(1440, '내일 병원 가는 날입니다'), ...(leaveBeforeMin ? alarm(leaveBeforeMin, '병원으로 출발할 시간입니다') : []), 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
