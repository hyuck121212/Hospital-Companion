import { expect, test } from '@playwright/test';
import { choose, open, said, SHOTS } from './util';

test('집에서 병원까지: 찾기 → 확인 → 출발지 → 길 → 단계별 안내 → 도착', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(String(e)));
  await open(page);
  await page.screenshot({ path: `${SHOTS}/01-home.png` });
  await choose(page, '경북대병원');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('경북대학교병원');
  await expect(page.getByRole('link', { name: /전화하기/ })).toHaveAttribute('href', /^tel:\d+/);
  await page.screenshot({ path: `${SHOTS}/02-hospital.png` });
  await page.getByRole('button', { name: '맞아요, 길 찾기' }).click();
  await page.screenshot({ path: `${SHOTS}/03-origin.png` });
  await page.getByRole('button', { name: '지금 있는 곳에서' }).click();
  await expect(page.getByRole('button', { name: '이 길로 가기' }).first()).toBeVisible({ timeout: 30000 });
  const card = page.locator('.card.pick');
  for (const t of ['걸리는 시간', '모두 걷는 거리', '한 번에 가장 길게', '갈아타기', '계단']) await expect(card).toContainText(t);
  await expect(page.getByText('실시간 조회 미연결')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/04-routes.png`, fullPage: true });
  await card.getByRole('button', { name: '이 길로 가기' }).click();
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const title = await page.getByRole('heading', { level: 1 }).innerText(); seen.add(title);
    await page.screenshot({ path: `${SHOTS}/05-guide-${i + 1}.png` });
    if (title.includes('도착했어요')) break;
    expect(await page.locator('main button.primary').count()).toBe(1); // 한 화면에 다음 행동 하나
    await page.locator('main button.primary').click();
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(title);
  }
  const all = [...seen].join('\n');
  expect(all).toMatch(/타세요/); expect(all).toMatch(/내리세요/); expect(all).toMatch(/도착했어요/);
  expect(await said(page)).toMatch(/도착했습니다/);
  expect(errors).toEqual([]);
});

test('이름이 겹치는 병원은 되묻고 임의로 고르지 않는다', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '글자로 찾기' }).click();
  await page.getByLabel('병원 이름').fill('동산병원'); await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('어느 병원인가요?');
  expect(await page.locator('main button.left').count()).toBeGreaterThan(1);
  await page.screenshot({ path: `${SHOTS}/06-pick.png` });
});

test('막차가 끊긴 시각에는 길을 지어내지 않고 내일 길을 권한다', async ({ page }) => {
  await open(page, '2026-12-22T23:55:00+09:00');
  await choose(page, '칠곡경북대병원'); await page.getByRole('button', { name: '맞아요, 길 찾기' }).click(); await page.getByRole('button', { name: '지금 있는 곳에서' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '운행이 끝났거나' })).toBeVisible({ timeout: 40000 });
  await expect(page.getByRole('button', { name: '이 길로 가기' })).toHaveCount(0);
  await page.getByRole('button', { name: '내일 오전 9시 길 보기' }).click();
  await expect(page.getByRole('button', { name: '이 길로 가기' }).first()).toBeVisible({ timeout: 40000 });
});

test('첫차 전 새벽에는 오래 기다리게 하지 않고 나설 시각을 알려 준다', async ({ page }) => {
  await open(page, '2026-12-22T03:00:00+09:00');
  await choose(page, '칠곡경북대병원'); await page.getByRole('button', { name: '맞아요, 길 찾기' }).click(); await page.getByRole('button', { name: '지금 있는 곳에서' }).click();
  await expect(page.getByText(/지금은 차가 없어요. 오전 5시 \d+분에 나서세요|지금은 차가 없어요. 오전 5시에 나서세요/).first()).toBeVisible({ timeout: 40000 });
  expect(Number((await page.locator('.card.pick dd').first().innerText()).match(/약 (\d+)분/)![1])).toBeLessThan(150);
});

test('계단은 직접 고르고 한 번 더 확인해야만 허용된다', async ({ page }) => {
  await open(page); await choose(page, '영남대병원'); await page.getByRole('button', { name: '맞아요, 길 찾기' }).click(); await page.getByRole('button', { name: '지금 있는 곳에서' }).click();
  await page.getByText('길 찾는 방법 바꾸기').click({ timeout: 30000 });
  await expect(page.getByRole('button', { name: '계단 피하기' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '계단 이용 가능' }).click();
  await expect(page.getByRole('button', { name: '계단 피하기' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '네, 계단도 괜찮아요' }).click();
  await expect(page.getByRole('button', { name: '이 길로 가기' }).first()).toBeVisible({ timeout: 30000 });
});

test('위치를 못 쓰면 역 이름으로 출발지를 고를 수 있다', async ({ page, context }) => {
  await context.clearPermissions(); await open(page); await choose(page, '파티마병원'); await page.getByRole('button', { name: '맞아요, 길 찾기' }).click();
  await page.getByRole('button', { name: '지금 있는 곳에서' }).click(); await expect(page.getByRole('alert')).toBeVisible({ timeout: 20000 });
  await page.getByLabel(/다른 곳에서/).fill('반월당'); await page.getByRole('button', { name: '반월당역', exact: true }).click();
  await expect(page.getByRole('button', { name: '이 길로 가기' }).first()).toBeVisible({ timeout: 30000 });
});

test('예약 메모: 저장, 나설 시간, 달력 파일, 삭제 확인', async ({ page }) => {
  await open(page, undefined, { home: { name: '집', lat: 35.8562, lon: 128.6252 } });
  await choose(page, '경북대병원'); await page.getByRole('button', { name: '예약 메모' }).click();
  await page.getByLabel('날짜').fill('2026-12-24'); await page.getByLabel('시간').fill('10:30'); await page.getByLabel(/진료과/).fill('내과'); await page.getByRole('button', { name: '저장' }).click();
  await page.getByRole('button', { name: '뒤로' }).click(); await page.getByRole('button', { name: '뒤로' }).click();
  await page.locator('main button', { hasText: '예약 메모' }).click();
  await expect(page.getByText(/아직 확인 전/)).toBeVisible(); await expect(page.getByText(/나서면 20분 먼저/)).toBeVisible({ timeout: 40000 });
  await page.screenshot({ path: `${SHOTS}/07-appointment.png` });
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '휴대전화 달력에 넣기' }).click()]); expect(file.suggestedFilename()).toBe('병원예약.ics');
  await page.getByRole('button', { name: '지우기' }).click(); await page.getByRole('button', { name: '정말 지우기' }).click(); await expect(page.getByText('적어 둔 예약이 없어요')).toBeVisible();
});

test('119는 단추를 눌러야만 걸리고 저절로 걸리지 않는다', async ({ page }) => {
  await open(page); await page.getByRole('button', { name: '도움' }).click();
  await expect(page.getByRole('link', { name: '119 전화하기' })).toHaveAttribute('href', 'tel:119'); expect(page.url()).not.toContain('tel:');
  await page.getByRole('button', { name: '여기가 어디예요?' }).click(); await expect(page.getByText(/정류장 근처예요/)).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/08-help.png` });
});

test('버스 시간은 시간표 기준임을 밝힌다', async ({ page }) => {
  await open(page); await page.getByRole('button', { name: '버스 시간' }).click(); await page.getByRole('button', { name: '가까운 정류장 찾기' }).click(); await page.locator('main button.left').first().click();
  await expect(page.getByText('실시간 조회 미연결')).toBeVisible(); await expect(page.locator('.tag').first()).toBeVisible({ timeout: 20000 });
  await page.screenshot({ path: `${SHOTS}/09-buses.png` });
});

test('저장한 내용을 모두 지울 수 있다', async ({ page }) => {
  await open(page, undefined, { home: { name: '집', lat: 35.8562, lon: 128.6252 }, guardianTel: '010-0000-0000' });
  await page.getByRole('button', { name: '설정' }).click(); await page.getByRole('button', { name: /모두 지우기/ }).click(); await page.getByRole('button', { name: '정말 모두 지우기' }).click();
  const s = await page.evaluate(() => JSON.parse(localStorage.getItem('hospital-companion/v1')!)); expect(s.home).toBeNull(); expect(s.guardianTel).toBe('');
});
