import { expect, test } from '@playwright/test';
import { choose, open } from './util';

test.use({ serviceWorkers: 'allow' });
test('한 번 연 뒤에는 인터넷이 끊겨도 병원을 찾고 길을 계산한다', async ({ page, context }) => {
  test.setTimeout(120000);
  await open(page); // 첫 방문 한 번뿐이다. 다시 열어 저장을 채우는 과정을 넣지 않는다
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state), { timeout: 30000 }).toBe('activated');
  const cdp = await context.newCDPSession(page); await cdp.send('Network.clearBrowserCache'); // 브라우저 임시 저장에 기대지 않는다
  await context.setOffline(true); await page.reload();
  await expect(page.locator('.mic')).toBeEnabled({ timeout: 20000 });
  await choose(page, '경북대병원'); await page.getByRole('button', { name: '맞아요, 길 찾기' }).click(); await page.getByRole('button', { name: '지금 있는 곳에서' }).click();
  await expect(page.locator('.card.pick')).toBeVisible({ timeout: 40000 });
});
