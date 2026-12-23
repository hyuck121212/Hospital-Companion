import { defineConfig } from '@playwright/test';
// 내 컴퓨터에서는 설치된 Edge를, CI에서는 Playwright Chromium을 쓴다.
export default defineConfig({
  testDir: 'e2e', timeout: 60000, workers: process.env.CI ? 2 : 3, fullyParallel: true, reporter: [['list']],
  use: {
    baseURL: process.env.E2E_URL ?? 'http://localhost:4783', viewport: { width: 390, height: 844 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', permissions: ['geolocation'],
    geolocation: { latitude: 35.8562, longitude: 128.6252, accuracy: 20 }, serviceWorkers: 'block', channel: process.env.CI ? undefined : 'msedge',
  },
  webServer: process.env.E2E_URL ? undefined : { command: 'npm run preview', url: 'http://localhost:4783', reuseExistingServer: false },
});
