/** 운영체제 한국어 음성으로 읽기. 외부 TTS를 쓰지 않는다. */
let last = '', rate = 0.9, muted = false, speaking = false, token = 0;
const listeners = new Set<(on: boolean) => void>();
const emit = (on: boolean) => { speaking = on; listeners.forEach(f => f(on)); };
export const canSpeak = () => typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';
export const hasKorean = () => canSpeak() && speechSynthesis.getVoices().some(v => v.lang.replace('_', '-').startsWith('ko'));
/** 기기 안에서 처리되는 음성을 먼저 고른다. 온라인 음성밖에 없으면 문장이 외부로 갈 수 있어 쓰지 않는다. */
function voice() { return speechSynthesis.getVoices().find(v => v.lang.replace('_', '-').startsWith('ko') && v.localService); }

export function say(text: string, opts: { remember?: boolean } = {}): Promise<void> {
  if (opts.remember !== false) last = text;
  stop();
  if (muted || !canSpeak()) return Promise.resolve();
  const my = ++token;
  return new Promise(resolve => {
    const v = voice();
    const voices = speechSynthesis.getVoices();
    if (!v && voices.length) return resolve(); // 기기에 한국어 음성이 없음: 글자로만 안내
    const parts = text.split(/(?<=[.?!])\s+/).filter(Boolean);
    const next = (i: number) => {
      if (my !== token) return resolve();
      if (i >= parts.length) { emit(false); return resolve(); }
      const u = new SpeechSynthesisUtterance(parts[i]);
      u.lang = 'ko-KR'; u.rate = rate; if (v) u.voice = v;
      u.onend = () => next(i + 1); u.onerror = () => { if (my === token) emit(false); resolve(); };
      speechSynthesis.speak(u);
    };
    emit(true); next(0);
  });
}
export function repeat() { return last ? say(last) : Promise.resolve(); }
export function stop() { token++; if (canSpeak()) speechSynthesis.cancel(); if (speaking) emit(false); }
export const setRate = (r: number) => { rate = r; };
export const setMuted = (m: boolean) => { muted = m; if (m) stop(); };
export const lastSaid = () => last;
export const isSpeaking = () => speaking;
export const onSpeaking = (f: (on: boolean) => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
