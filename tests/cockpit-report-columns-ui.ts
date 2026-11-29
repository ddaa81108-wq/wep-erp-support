import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { cockpitPreviewFixture } from './helpers/cockpitPreviewFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';

const { db, admin } = cockpitPreviewFixture();
const state = () =>
  JSON.stringify(
    [
      'customers',
      'debt_transactions',
      'treasury_cash_entries',
      'purchase_entries',
      'daily_financial_closings',
    ].map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()),
  );
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', publicOrigin: '', internetRequired: false, secureCookie: false }),
);
const browser = await chromium.launch();
mkdirSync('artifacts/cockpit-report-columns', { recursive: true });
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1080 },
    reducedMotion: 'reduce',
  });
  await context.addCookies([
    { name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base },
  ]);
  await context.addInitScript(() => localStorage.setItem('abdo-shell-appearance', 'cockpit'));
  const page = await context.newPage(),
    errors: string[] = [],
    writes: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (request) => {
    if (!['GET', 'HEAD'].includes(request.method())) writes.push(request.url());
  });
  await page.goto(base + '/erp');
  await page.locator('.sidebar nav').getByRole('button', { name: 'التقارير الذكية', exact: true }).click();
  await expect(page.getByTestId('report-closing-net')).toBeVisible();
  const before = state();
  const amounts = await page
    .locator(
      '[data-testid="report-closing-net"],[data-testid="report-net"],.report-source strong,.closing-visible-history td:nth-child(2)',
    )
    .allTextContents();
  for (const theme of ['light', 'dark'])
    for (const width of [1920, 1600, 1280, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1080 });
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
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
        `${theme}/${width}: outer overflow`,
      );
      assert.deepEqual(
        await page
          .locator(
            '[data-testid="report-closing-net"],[data-testid="report-net"],.report-source strong,.closing-visible-history td:nth-child(2)',
          )
          .allTextContents(),
        amounts,
      );
      await expect(page.getByTestId('closing-history-row')).toHaveCount(20);
      assert.ok(
        await page
          .locator('.closing-visible-history td:nth-child(2)')
          .evaluateAll((nodes) => nodes.every((el) => el.scrollWidth <= el.clientWidth + 1)),
        'Complete snapshot amounts',
      );
      const closing = await page.locator('.report-overview-layout>.report-closings').boundingBox(),
        rest = await page.locator('.report-overview-side').boundingBox();
      assert.ok(closing && rest);
      if (width > 1100) {
        assert.ok(
          Math.abs(closing.width - rest.width) < 2 &&
            Math.abs(closing.y - rest.y) < 2 &&
            closing.x >= rest.x + rest.width,
          'Equal side-by-side columns, 05:00 on the right',
        );
      } else
        assert.ok(rest.y >= closing.y + closing.height, 'Phone/tablet reading order preserves 05:00 first');
      if ([1600, 390].includes(width))
        await page.screenshot({
          path: `artifacts/cockpit-report-columns/${theme}-${width}.png`,
          fullPage: true,
        });
    }
  await page.setViewportSize({ width: 1600, height: 1080 });
  await page.getByTestId('closing-history-row').first().getByRole('button').click();
  await expect(page.locator('.closing-journal-modal')).toBeVisible();
  await page.locator('.closing-journal-modal').getByRole('button', { name: 'إغلاق', exact: true }).click();
  await page.locator('.report-source').first().click();
  await expect(page.locator('.report-details-modal')).toBeVisible();
  await page.locator('.report-details-modal').getByRole('button', { name: 'إغلاق', exact: true }).click();
  await page.getByRole('button', { name: 'تحديث بيانات التقرير الآن', exact: true }).click();
  await expect(page.getByRole('button', { name: 'تحديث بيانات التقرير الآن', exact: true })).toBeEnabled();
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  assert.equal(state(), before);
  console.log(
    'PASS reports: two equal desktop columns, responsive order, 20 full snapshot values, unchanged amounts, journal/source details and refresh. 14 theme/width states. No financial writes.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
