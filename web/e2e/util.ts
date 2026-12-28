import { expect, type Page } from '@playwright/test';
export const SHOTS = '../docs/screenshots';
/** 평일 오전 10시로 고정하고, 읽어 준 문장을 모은다 */
export async function open(page: Page, at = '2026-12-22T10:00:00+09:00', saved?: object) {
  await page.clock.setFixedTime(new Date(at));
  await page.addInitScript((s: object | undefined) => {
    if (s && !localStorage.getItem('hospital-companion/v1')) localStorage.setItem('hospital-companion/v1', JSON.stringify(s));
    const said: string[] = (window as unknown as { said: string[] }).said = [];
    const v = { lang: 'ko-KR', localService: true, name: 'test', default: true, voiceURI: 'test' };
    speechSynthesis.getVoices = () => [v] as SpeechSynthesisVoice[];
    speechSynthesis.speak = u => { said.push(u.text); setTimeout(() => u.onend?.(new Event('end') as SpeechSynthesisEvent), 5); };
    const V = Object.getOwnPropertyDescriptor(SpeechSynthesisUtterance.prototype, 'voice')!;
    Object.defineProperty(SpeechSynthesisUtterance.prototype, 'voice', { ...V, set() { /* 시험용 음성 객체 */ } });
  }, saved);
  await page.goto('./'); // E2E_URL이 하위 주소(…/Hospital-Companion/)여도 그대로 시험한다
  await expect(page.locator('.mic')).toBeEnabled({ timeout: 20000 });
}
export const said = (page: Page) => page.evaluate(() => (window as unknown as { said: string[] }).said.join(' '));
export async function choose(page: Page, q: string, nth = 0) {
  await page.getByRole('button', { name: '글자로 찾기' }).click();
  await page.getByLabel('병원 이름').fill(q);
  await page.locator('main button.left').nth(nth).click();
}
