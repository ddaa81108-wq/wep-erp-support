import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { cockpitPreviewFixture } from './helpers/cockpitPreviewFixture.ts';
import { listPurchases } from '../src/server/domain/purchaseQueries.ts';
import { createPurchaseEntry } from '../src/server/domain/purchaseEntryCommands.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';

const { db, admin } = cockpitPreviewFixture();
for (let index = 0; index < 30; index++) {
  const page = listPurchases(db, admin, 'al_bayan', null, null);
  createPurchaseEntry(
    db,
    admin,
    'al_bayan',
    {
      requestId: `purchase-viewport-${index}`,
      expectedDayVersion: page.day.version,
      itemCode: 'custom',
      itemLabel: `عملية اختبار ${index + 1}`,
      egpValueUnits: 520,
      calculationMode: 'divide',
      exchangeRate: '5.2',
      paidUnits: 40,
      vodafoneConsumedUnits: 0,
    },
    'test',
  );
}
const financialState = () => JSON.stringify(db.prepare('SELECT * FROM purchase_entries ORDER BY id').all());
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', publicOrigin: '', secureCookie: false, internetRequired: false }),
);
const browser = await chromium.launch();
mkdirSync('artifacts/cockpit-purchase-viewport', { recursive: true });
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    reducedMotion: 'reduce',
  });
  await context.addCookies([
    { name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base },
  ]);
  await context.addInitScript(() => localStorage.setItem('abdo-shell-appearance', 'cockpit'));
  const page = await context.newPage(),
    errors: string[] = [],
    writes: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (!['GET', 'HEAD'].includes(request.method())) writes.push(request.url());
  });
  await page.goto(base + '/erp');
  await page.locator('.sidebar nav').getByRole('button', { name: 'قسم المشتريات', exact: true }).click();
  await expect(page.locator('.purchase-row')).toHaveCount(37);
  const before = financialState();
  const register = page.locator('.purchase-register');
  const atEnd = () => register.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop < 3);
  for (const theme of ['light', 'dark'])
    for (const viewport of [
      { width: 1920, height: 1080 },
      { width: 1600, height: 900 },
      { width: 1366, height: 768 },
      { width: 1024, height: 768 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      await expect.poll(atEnd).toBe(true);
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          document
            .getAnimations()
            .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
            .map((a) => a.finished.catch(() => {})),
        );
      });
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2),
        false,
        'No page overflow',
      );
      const regBox = await register.boundingBox(),
        head = await page.locator('.purchase-grid-head').boundingBox();
      assert.ok(regBox && head);
      assert.ok(
        Math.abs(head.y - regBox.y - 1) <= 2,
        'Opaque header covers the entire top of the scrolling area',
      );
      await expect(page.locator('.purchase-grid-head')).toHaveCSS('opacity', '1');
      await expect(page.locator('.purchase-grid-head')).toHaveCSS(
        'background-color',
        theme === 'light' ? 'rgb(16, 35, 62)' : 'rgb(11, 23, 41)',
      );
      if (viewport.width > 900) {
        assert.ok(
          Math.abs(regBox.y + regBox.height - viewport.height) <= 22,
          `Register reaches the bottom: ${JSON.stringify(regBox)}`,
        );
        if (viewport.height >= 900) {
          const rail = await page.locator('.purchase-workbar').boundingBox();
          const cards = await page.locator('.purchase-metrics>article').all();
          const last = await cards[cards.length - 1].boundingBox();
          assert.ok(rail && last && Math.abs(rail.y + rail.height - last.y - last.height) <= 20,
            'Summary cards fill the left rail without changing their values or heights');
        }
        const buttons = await page
          .locator('.purchase-workbar .purchase-head-actions button')
          .evaluateAll((nodes) =>
            nodes.map((el) => ({
              w: el.getBoundingClientRect().width,
              h: el.getBoundingClientRect().height,
              radius: getComputedStyle(el).borderRadius,
            })),
          );
        assert.ok(
          buttons.every(
            (button) => Math.abs(button.w - buttons[0].w) < 2 && button.h === 36 && button.radius === '5px',
          ),
          'Four sidebar buttons share dimensions and shape',
        );
      }
      const total = await page.locator('.purchase-register-grand-total').boundingBox(),
        editor = await page.locator('.purchase-inline-editor').boundingBox();
      assert.ok(total && total.height <= 75, 'Register totals are compact');
      assert.ok(editor && editor.height <= 170, 'New entry stays compact');
      await expect(page.locator('.purchase-metrics>article.liability').first().locator('b')).toHaveCSS(
        'color',
        theme === 'light' ? 'rgb(172, 36, 56)' : 'rgb(255, 139, 156)',
      );
      await expect(page.locator('.purchase-metrics>article.vodafone.credit b')).toHaveCSS(
        'color',
        theme === 'light' ? 'rgb(8, 116, 67)' : 'rgb(119, 227, 172)',
      );
      await page.screenshot({ path: `artifacts/cockpit-purchase-viewport/${theme}-${viewport.width}.png` });
    }
  await page.setViewportSize({ width: 1600, height: 900 });
  await register.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect.poll(() => register.evaluate((el) => el.scrollTop)).toBe(0);
  await page.setViewportSize({ width: 1600, height: 850 });
  await expect.poll(() => register.evaluate((el) => el.scrollTop)).toBe(0);
  await page.getByRole('button', { name: 'سمسم', exact: true }).click();
  await expect(page.locator('.purchase-opening')).toBeVisible();
  await page.getByRole('button', { name: 'البيان', exact: true }).click();
  await expect(page.locator('.purchase-row')).toHaveCount(37);
  await expect.poll(atEnd).toBe(true);
  assert.equal(financialState(), before);
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  console.log(
    'PASS purchase viewport: opaque header, full-height register, latest entries, compact totals/editor, matching controls, semantic colors, retained history position and merchant navigation. Ten day/night viewports, no financial writes.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
