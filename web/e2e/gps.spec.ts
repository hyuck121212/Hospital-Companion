import { expect, test, type Page } from '@playwright/test';
import { choose, open, said } from './util';

/** 실제 자료로 계산한 길의 좌표를 따라 위치를 옮긴다(가상 이동). 실제로 걷거나 타 본 시험은 아니다. */
type Pt = { lat: number; lon: number; name?: string };
const START = new Date('2026-12-22T10:00:00+09:00').getTime();
async function guide(page: Page) {
  await open(page, undefined, { consent: { deviceModel: false, browserSpeech: false, location: true } });
  await choose(page, '경북대병원'); await page.getByRole('button', { name: '맞아요, 길 찾기' }).click(); await page.getByRole('button', { name: '지금 있는 곳에서' }).click();
  await page.locator('.card.pick').getByRole('button', { name: '이 길로 가기' }).click({ timeout: 30000 }); await expect(page.locator('.now')).toBeVisible();
  const legs = await page.evaluate(() => JSON.parse(sessionStorage.getItem('hospital-companion/trip')!).it.legs) as { kind: string; stops?: Pt[]; walk?: { path: [number, number][] } }[];
  let s = 0; const move = async (p: Pt, accuracy = 15, seconds = 12) => { s += seconds; await page.clock.setFixedTime(new Date(START + s * 1000)); await page.context().setGeolocation({ latitude: p.lat, longitude: p.lon, accuracy }); await page.waitForTimeout(150); };
  return { legs, move };
}
const off = (p: Page) => p.getByText('안내한 길에서 벗어난 것 같아요');

test('길을 따라 걸으면 조용하고, 계속 벗어나면 알리고 다시 찾게 한다', async ({ page }) => {
  const { legs, move } = await guide(page), path = legs[0].walk!.path.map(([lat, lon]) => ({ lat, lon })); expect(path.length).toBeGreaterThan(2);
  for (const p of path) await move(p); await expect(off(page)).toHaveCount(0);
  const far = (d: number) => ({ lat: path[0].lat + 0.004 + d * 1e-5, lon: path[0].lon });
  for (let i = 0; i < 4; i++) await move(far(i), 200); await expect(off(page)).toHaveCount(0); // 오차가 큰 위치로는 판단하지 않는다
  await move(far(5)); await expect(off(page)).toHaveCount(0); // 한 번 튄 위치로 놀라게 하지 않는다
  for (let i = 6; i < 9; i++) await move(far(i)); await expect(off(page)).toBeVisible(); expect(await said(page)).toMatch(/벗어난 것 같아요/);
  await page.getByRole('button', { name: '지금 있는 곳에서 다시 찾기' }).click(); await expect(page.getByRole('heading', { level: 1 })).toHaveText('어디에서 출발하세요?');
  await page.getByRole('button', { name: '지금 있는 곳에서' }).click(); await expect(page.locator('.card.pick')).toBeVisible({ timeout: 30000 });
});
test('버스를 타고 가면 남은 정류장을 세고 내릴 곳을 미리 알린다', async ({ page }) => {
  const { legs, move } = await guide(page), bus = legs.find(l => l.kind === 'bus')!, stops = bus.stops!, n = stops.length - 1; expect(n).toBeGreaterThan(1);
  for (let i = 0; i < 5 && !/내리세요/.test(await page.getByRole('heading', { level: 1 }).innerText()); i++) { const h = await page.getByRole('heading', { level: 1 }).innerText(); await page.locator('main button.primary').click(); await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(h); }
  await expect(page.getByRole('heading', { level: 1 })).toContainText(stops[n].name!);
  for (let i = 0; i <= n; i++) {
    await move(stops[i], 15, 60); await expect(page.locator('.now .big')).toHaveText(i < n ? `${n - i} 정류장` : '지금');
    const t = await said(page); expect(/다음에 내리세요/.test(t)).toBe(i >= n - 1); expect(/지금 내리세요/.test(t)).toBe(i === n);
  }
  await expect(page.getByRole('heading', { level: 1 })).toContainText('내리세요'); // 저절로 다음 단계로 넘기지 않는다
});
