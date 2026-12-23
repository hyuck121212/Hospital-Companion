import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { choose, open } from './util';

const HOME = { home: { name: '집', lat: 35.8562, lon: 128.6252 }, favorites: ['hd462883e7b'], guardianTel: '010-0000-0000' };
const back = (p: Page) => p.getByRole('button', { name: '뒤로' }).click();
/** 앱의 모든 화면을 차례로 연다 */
async function visit(page: Page, check: (name: string) => Promise<void>) {
  await check('첫 화면');
  await page.getByRole('button', { name: '글자로 찾기' }).click(); await page.getByLabel('병원 이름').fill('동산병원'); await expect(page.locator('main button.left').first()).toBeVisible(); await check('글자 찾기');
  await page.keyboard.press('Enter'); await expect(page.getByRole('heading', { level: 1 })).toHaveText('어느 병원인가요?'); await check('되묻기'); await back(page); await back(page);
  await page.getByRole('button', { name: '자주 가는 병원' }).click(); await check('자주 가는 병원'); await back(page);
  await page.getByRole('button', { name: '예약 메모' }).click(); await check('예약'); await page.getByRole('button', { name: '새 메모 적기' }).click(); await page.getByRole('button', { name: '저장' }).click(); await expect(page.getByRole('alert')).toBeVisible(); await check('예약 적기 오류'); await back(page); await back(page);
  await page.getByRole('button', { name: '버스 시간' }).click(); await page.getByRole('button', { name: '가까운 정류장 찾기' }).click(); await page.locator('main button.left').first().click(); await expect(page.locator('.tag').first()).toBeVisible({ timeout: 20000 }); await check('버스'); await back(page);
  await page.getByRole('button', { name: '설정' }).click(); await check('설정'); await page.getByRole('button', { name: '자료 출처와 한계' }).click(); await page.getByText(/자료 \d+가지 보기/).click(); await check('자료'); await back(page);
  await page.getByRole('button', { name: '말로 쓰기 준비' }).click(); await check('말 준비'); await back(page); await back(page);
  await page.getByRole('button', { name: '도움' }).click(); await page.getByRole('button', { name: '여기가 어디예요?' }).click(); await expect(page.getByText(/정류장 근처예요/)).toBeVisible(); await check('도움'); await back(page);
  await choose(page, '경북대병원'); await page.getByText('자세한 정보').click(); await check('병원'); await page.getByRole('button', { name: '맞아요, 길 찾기' }).click(); await check('출발지');
  await page.getByRole('button', { name: '지금 있는 곳에서' }).click(); await page.getByText('길 찾는 방법 바꾸기').click({ timeout: 40000 }); await page.getByRole('button', { name: '계단 이용 가능' }).click(); await check('길');
  await page.locator('.card.pick').getByRole('button', { name: '이 길로 가기' }).click(); await expect(page.locator('.now')).toBeVisible(); await check('안내');
}
for (const [label, ui] of [['기본', {}], ['고대비', { contrast: true }]] as const)
  test(`모든 화면이 WCAG 2.2 AA 자동 검사를 통과한다 (${label})`, async ({ page }) => {
    test.setTimeout(150000); await open(page, undefined, { ...HOME, ui: { scale: 1, contrast: false, rate: 0.9, muted: false, ...ui } }); const bad: string[] = [];
    await visit(page, async n => { const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze(); for (const v of r.violations) bad.push(`${n}: ${v.id} — ${v.nodes.slice(0, 3).map(x => x.target + ' ' + (x.any[0]?.message ?? '')).join(' | ')}`); });
    expect(bad).toEqual([]);
  });
for (const [label, width, scale] of [['200% 확대(가로 195px)', 195, 1], ['아주 큰 글자', 390, 1.45], ['작은 휴대전화 + 아주 큰 글자', 320, 1.45]] as const)
  test(`글자가 잘리거나 옆으로 넘치지 않고 단추가 충분히 크다 (${label})`, async ({ page }) => {
    test.setTimeout(150000); await page.setViewportSize({ width, height: 844 }); await open(page, undefined, { ...HOME, ui: { scale, contrast: false, rate: 0.9, muted: false } }); const bad: string[] = [];
    await visit(page, async n => bad.push(...await page.evaluate(n => {
      const out: string[] = [], W = document.documentElement.clientWidth; if (document.documentElement.scrollWidth > W + 1) out.push(`${n}: 가로 넘침 ${document.documentElement.scrollWidth} > ${W}`);
      for (const e of document.querySelectorAll<HTMLElement>('button, a.btn, summary, input, textarea, h1, h2, dd, dt, p')) {
        const r = e.getBoundingClientRect(); if (!r.width) continue; const t = (e.innerText || e.getAttribute('aria-label') || e.tagName).slice(0, 20);
        if (e.matches('button, a.btn, summary, input, textarea') && (r.height < 48 || r.width < 48)) out.push(`${n}: 작은 단추 ${t} ${r.width | 0}x${r.height | 0}`);
        if (r.right > W + 1 || r.left < -1 || (e.scrollWidth > e.clientWidth + 2 && !e.matches('input, textarea') && getComputedStyle(e).display !== 'inline')) out.push(`${n}: 잘림 ${t}`);
      } return out; }, n)));
    expect(bad).toEqual([]);
  });
test('키보드만으로 병원을 찾아 안내까지 갈 수 있다', async ({ page }) => {
  await open(page); const press = async (name: RegExp) => { for (let i = 0; i < 60; i++) { await page.keyboard.press('Tab'); const t = await page.evaluate(() => (document.activeElement as HTMLElement).innerText || document.activeElement!.getAttribute('aria-label') || document.activeElement!.tagName); if (name.test(t)) { const w = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineWidth); expect(parseFloat(w)).toBeGreaterThanOrEqual(3); return; } } throw new Error('초점이 닿지 않음 ' + name); };
  await press(/글자로 찾기/); await page.keyboard.press('Enter'); await press(/INPUT/); await page.keyboard.type('경북대병원'); await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused(); await press(/^경북대학교병원/); await page.keyboard.press('Enter'); await press(/길 찾기/); await page.keyboard.press('Enter'); await press(/지금 있는 곳/); await page.keyboard.press('Enter');
  await expect(page.locator('.card.pick')).toBeVisible({ timeout: 30000 }); await press(/이 길로 가기/); await page.keyboard.press('Space'); await expect(page.locator('.now')).toBeVisible();
});
test('아래 고정 단추가 화면 내용을 가리지 않는다', async ({ page }) => {
  await open(page); await choose(page, '경북대병원'); await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  const [a, b] = await page.evaluate(() => [document.querySelector('main')!.lastElementChild!.getBoundingClientRect().bottom, document.querySelector('.dock')!.getBoundingClientRect().top]); expect(a).toBeLessThanOrEqual(b);
});
