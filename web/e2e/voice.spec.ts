import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { open, said, SHOTS } from './util';

/** 마이크 대신 준비한 말소리를 차례로 흘려보낸다. 녹음 → 말끝 판정 → 기기 안 Whisper → 의도 이해 → 화면 이동을 모두 실제 코드로 지난다. */
async function speakLater(page: Page, clips: string[]) {
  await page.addInitScript((list: string[]) => {
    let i = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext(), out = ctx.createMediaStreamDestination(), b64 = list[i++];
      if (b64) { const buf = await ctx.decodeAudioData(Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer), s = ctx.createBufferSource(); s.buffer = buf; s.connect(out); s.start(ctx.currentTime + 0.4); }
      return out.stream;
    };
  }, clips.map(c => readFileSync(new URL(`./audio/${c}.wav`, import.meta.url)).toString('base64')));
}
const CONSENT = { consent: { deviceModel: true, browserSpeech: false, location: false } };
test.describe.configure({ mode: 'serial', timeout: 180000 });

test('마이크를 한 번만 누르고 말로만 병원 길 안내까지 간다', async ({ page }) => {
  const outside: string[] = [], models: string[] = []; page.on('request', r => { const u = new URL(r.url()); if (u.pathname.endsWith('.onnx')) models.push(u.pathname); if (u.origin !== new URL(process.env.E2E_URL ?? 'http://localhost:4783').origin && !/^(blob|data):/.test(r.url())) outside.push(r.url()); });
  await speakLater(page, ['go', 'yes', 'from', 'yes', 'yes']); await open(page, undefined, CONSENT);
  await page.locator('.mic').click(); await page.screenshot({ path: `${SHOTS}/10-listening.png` });
  await expect(page.getByRole('heading', { level: 1 })).toContainText('경북대학교병원', { timeout: 60000 });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('어디에서 출발하세요?', { timeout: 40000 });
  await expect(page.getByRole('heading', { level: 1 })).toContainText('가는 길', { timeout: 60000 }); await expect(page.getByText('반월당역')).toBeVisible();
  await expect(page.locator('.now')).toBeVisible({ timeout: 60000 }); expect(await said(page)).toMatch(/걸어가세요|타세요/);
  expect(outside).toEqual([]); // 말소리도 글자도 밖으로 나가지 않는다
  expect(models.length).toBe(2); expect(new Set(models).size).toBe(2); // 큰 파일을 두 번 받지 않는다
});
test('느린 말: 전화 요청은 번호 화면만 열고 저절로 걸지 않는다', async ({ page }) => {
  await speakLater(page, ['call']); await open(page, undefined, CONSENT); await page.locator('.mic').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/영남대학교/, { timeout: 60000 }); await expect(page.getByRole('link', { name: /전화하기/ })).toHaveClass(/primary/);
});
test('느린 말: 구급차를 부르면 119 화면이 열린다', async ({ page }) => {
  await speakLater(page, ['emergency']); await open(page, undefined, CONSENT); await page.locator('.mic').click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('119', { timeout: 60000 });
});
test('말이 없으면 오류 없이 다시 말해 달라고 한다', async ({ page }) => {
  await speakLater(page, []); await open(page, undefined, CONSENT); await page.locator('.mic').click(); await expect(page.getByText('말씀이 들리지 않았어요.')).toBeVisible({ timeout: 40000 });
});
test('마이크를 막으면 글자 찾기로 안내한다', async ({ page }) => {
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('x', 'NotAllowedError'); }; });
  await open(page, undefined, CONSENT); await page.locator('.mic').click(); await expect(page.getByText(/마이크 사용이 막혀 있어요/)).toBeVisible(); await expect(page.getByRole('button', { name: '글자로 찾기' })).toBeVisible();
});
test.describe('오프라인', () => {
  test.use({ serviceWorkers: 'allow' });
  test('말로 쓰기를 준비해 두면 인터넷이 끊겨도 말로 병원을 찾는다', async ({ page, context }) => {
    await speakLater(page, ['go']); await open(page); await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state), { timeout: 30000 }).toBe('activated');
    await page.locator('.mic').click(); await page.getByRole('button', { name: /받기|준비하기/ }).first().click(); await expect.poll(() => said(page), { timeout: 60000 }).toMatch(/준비됐어요/);
    await expect.poll(() => page.evaluate(async () => (await (await caches.open('hc-model-v1')).keys()).filter(k => k.url.endsWith('.onnx')).length), { timeout: 30000 }).toBe(2);
    const cdp = await context.newCDPSession(page); await cdp.send('Network.clearBrowserCache'); await context.setOffline(true); await page.reload();
    await expect(page.locator('.mic')).toBeEnabled({ timeout: 20000 }); await page.locator('.mic').click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('경북대학교병원', { timeout: 60000 });
  });
});
