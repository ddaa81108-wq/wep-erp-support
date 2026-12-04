import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { mkdirSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { collectionFixture } from './helpers/collectionFixture.ts';

const { db, admin, collector } = collectionFixture();
db.prepare('UPDATE users SET is_owner=1 WHERE id=?').run(admin.id);
const before = JSON.stringify(db.prepare('SELECT * FROM debt_transactions ORDER BY id').all());
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', internetRequired: false, secureCookie: false }),
);
const browser = await chromium.launch();
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  await context.addCookies([
    { name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base },
  ]);
  const page = await context.newPage(),
    errors: string[] = [];
  let checks = 0;
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.url().endsWith('/api/operations/system-status')) checks++;
  });
  await page.goto(base + '/erp');
  await expect(
    page.locator('.sidebar nav').getByRole('button', { name: 'الإعدادات', exact: true }),
  ).toBeVisible({
    timeout: 30000,
  });
  assert.equal(checks, 0, 'no status fetch during normal navigation');
  await expect(page.getByRole('button', { name: 'حالة المنظومة', exact: true })).toHaveCount(0);
  await page.locator('.sidebar nav').getByRole('button', { name: 'الإعدادات', exact: true }).click();
  assert.equal(checks, 0, 'settings card does not prefetch status');
  await page.getByRole('button', { name: 'حالة المنظومة', exact: true }).click();
  const modal = page.locator('.system-status-page');
  await expect(modal.getByText('آخر مطابقة مالية', { exact: true })).toBeVisible();
  await expect(modal.getByText('لم يُتحقق بعد').first()).toBeVisible();
  const initialChecks = checks;
  await page.waitForTimeout(1500);
  assert.equal(checks, initialChecks, 'no background polling');
  mkdirSync('artifacts/system-status', { recursive: true });
  const appearance = page.locator('.shell-appearance-toggle');
  for (const shell of ['cockpit', 'original', '03']) {
    await page.setViewportSize({ width: 1500, height: 1000 });
    for (let i = 0; (await appearance.getAttribute('data-appearance')) !== shell && i < 3; i++)
      await appearance.click();
    for (const theme of ['light', 'dark']) {
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      for (const width of [1500, 1024, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(async()=>{await Promise.all(document.getAnimations().filter(item=>item.effect?.getComputedTiming().iterations!==Infinity).map(item=>item.finished.catch(()=>{})));});
        await expect(modal.getByText('إصدار الموقع والخادم')).toBeVisible();
        const overflow = await modal.evaluate((el) => el.scrollWidth > el.clientWidth + 2);
        if (overflow) console.log(JSON.stringify(await modal.evaluate(root => {
          const right=root.getBoundingClientRect().right,left=root.getBoundingClientRect().left;
          return [...root.querySelectorAll('*')].filter(el=>{const box=el.getBoundingClientRect();return box.width && (box.right>right+2 || box.left<left-2);}).map(el=>({tag:el.tagName,class:el.className,width:el.getBoundingClientRect().width,text:el.textContent?.slice(0,60),css: ['position','minWidth','maxWidth','flexWrap','display','gridTemplateColumns','width'].map(key=>[key,Reflect.get(getComputedStyle(el.parentElement!),key)]),root:root.getBoundingClientRect().toJSON()}));
        })));
        assert.equal(
          overflow,
          false,
          `${shell}/${theme}/${width} overflow`,
        );
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2),
          false,
          `${shell}/${theme}/${width} outer overflow`,
        );
      }
      await page.setViewportSize({ width: 1500, height: 1000 });
      await page.screenshot({ path: `artifacts/system-status/${shell}-${theme}.png` });
    }
  }
  await page.setViewportSize({ width: 1500, height: 1000 });
  mkdirSync('artifacts/system-status', { recursive: true });
  await page.screenshot({ path: 'artifacts/system-status/owner-panel.png' });
  await modal.getByRole('button', { name: 'العودة إلى الإعدادات', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'حالة المنظومة', exact: true })).toBeVisible();
  const employee = await browser.newContext();
  await employee.addCookies([
    { name: 'abdo_session', value: createSession(db, collector.id, '1', 12).token, url: base },
  ]);
  const employeePage = await employee.newPage();
  await employeePage.goto(base + '/erp');
  await expect(employeePage.locator('.sidebar')).toBeVisible();
  await expect(employeePage.getByRole('button', { name: 'حالة المنظومة', exact: true })).toHaveCount(0);
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM debt_transactions ORDER BY id').all()), before);
  assert.deepEqual(errors, []);
  console.log(
    'PASS owner status settings page: demand-only reads, no avatar button or polling, honest unknown state, 30 appearance/theme/viewport states, back navigation, owner/employee separation, unchanged financial data.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
