import { chromium } from '@playwright/test';
const b = await chromium.launch({ channel: 'msedge' }), p = await b.newPage();
p.on('console', m => console.log(m.type(), m.text().slice(0, 400))); p.on('pageerror', e => console.log('ERR', String(e).slice(0, 400))); p.on('requestfailed', r => console.log('FAIL', r.url(), r.failure()?.errorText));
await p.goto(process.argv[2] ?? 'http://localhost:4783'); await p.waitForTimeout(3000); console.log((await p.locator('body').innerText()).slice(0, 200)); await b.close();
