import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { cockpitPreviewFixture } from './helpers/cockpitPreviewFixture.ts';
import { listPurchases } from '../src/server/domain/purchaseQueries.ts';
import { finalizePurchaseDay } from '../src/server/domain/purchaseDayCommands.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { checkHeaderNotifications } from './helpers/headerNotificationPosition.ts';

const { db, admin, collector } = cockpitPreviewFixture();
const purchase = listPurchases(db, admin, 'al_bayan', null, null);
finalizePurchaseDay(
  db,
  admin,
  'al_bayan',
  { requestId: 'header-date-finalized', expectedDayVersion: purchase.day.version },
  'test',
);
const state = () =>
  JSON.stringify(
    ['customers', 'purchase_entries', 'purchase_days', 'debt_transactions', 'treasury_cash_entries'].map(
      (table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
    ),
  );
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', publicOrigin: '', secureCookie: false, internetRequired: false }),
);
const browser = await chromium.launch();
mkdirSync('artifacts/header-preferences', { recursive: true });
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
  await context.addInitScript(() => {
    if (!localStorage.getItem('abdo-shell-appearance'))
      localStorage.setItem('abdo-shell-appearance', 'cockpit');
  });
  const page = await context.newPage(),
    errors: string[] = [],
    writes: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (!['GET', 'HEAD'].includes(request.method())) writes.push(request.url());
  });
  await page.goto(base + '/erp');
  const before = state();
  await expect(page.locator('.header-preference-controls')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('.sidebar-controls button')).toHaveCount(1);
  await expect(page.locator('.shell-appearance-toggle')).toHaveCount(1);
  await expect(page.locator('.header-preference-controls .language-toggle')).toHaveCount(1);
  const appearance = page.locator('.shell-appearance-toggle');
  for (const section of [
    'قسم ديون العملاء',
    'قسم استلامات الديون',
    'قسم ديون الشركات',
    'أمانات ليبية',
    'أمانات مصرية',
    'صفحة المصراوية',
    'قسم المشتريات',
    'الخزينة',
    'التقارير الذكية',
    'الإعدادات',
  ]) {
    await page.locator('.sidebar nav').getByRole('button', { name: section, exact: true }).click();
    await expect(page.locator('.dashboard-section-heading')).toHaveText(section);
    const positions = await page
      .locator(
        '.dashboard-section-title,.header-preferences,.global-account-search,.readability-control,.sync-status,.notification-center',
      )
      .evaluateAll((nodes) => nodes.map((el) => ({ name: el.className, x: el.getBoundingClientRect().x })));
    const x = (name: string) => positions.find((el) => el.name.includes(name))!.x;
    assert.ok(
      x('dashboard-section-title') > x('header-preferences') &&
        x('header-preferences') > x('global-account-search') &&
        x('global-account-search') > x('readability-control') &&
        x('readability-control') > x('sync-status') &&
        x('sync-status') > x('notification-center'),
      'Requested shared header order',
    );
  }
  for (const shell of ['cockpit', 'original', '03']) {
    for (
      let attempt = 0;
      (await appearance.getAttribute('data-appearance')) !== shell && attempt < 3;
      attempt++
    )
      await appearance.click();
    await expect(appearance).toHaveAttribute('data-appearance', shell);
    for (const viewport of [
      { width: 1600, height: 900 },
      { width: 1280, height: 600 },
      { width: 390, height: 844 },
      { width: 320, height: 700 },
    ]) {
      await page.setViewportSize(viewport);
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
        `${shell}/${viewport.width}: no outer overflow`,
      );
      await checkHeaderNotifications(page, shell, viewport.width);
      if (viewport.width > 900) {
        assert.ok(
          await page.locator('.sidebar').evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
          `${shell}/${viewport.height}: all navigation fits without scrolling`,
        );
      } else {
        const menu = page.getByRole('button', { name: 'إعدادات العرض', exact: true });
        await expect(page.locator('.header-preference-controls')).toBeHidden();
        await menu.click();
        await expect(page.locator('.header-preference-controls')).toBeVisible();
        const popup = await page.locator('.header-preference-controls').boundingBox();
        assert.ok(
          popup && popup.x >= 0 && popup.x + popup.width <= viewport.width,
          'Phone popup fits viewport',
        );
        assert.ok(
          await page.locator('.header-preference-controls>button').evaluateAll((nodes) =>
            nodes.every((el) => {
              const box = el.getBoundingClientRect(),
                panel = el.parentElement!.getBoundingClientRect();
              return (
                box.x >= panel.x && box.right <= panel.right && box.y >= panel.y && box.bottom <= panel.bottom
              );
            }),
          ),
          'Every phone control stays inside its own popup',
        );
        const themeBefore = await page.locator('html').getAttribute('data-theme');
        await page.locator('.header-preference-controls .theme-toggle:not(.shell-appearance-toggle)').click();
        await expect(page.locator('html')).toHaveAttribute(
          'data-theme',
          themeBefore === 'light' ? 'dark' : 'light',
        );
        await page.locator('.header-preference-controls .theme-toggle:not(.shell-appearance-toggle)').click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', themeBefore!);
        await page.keyboard.press('Escape');
        await expect(menu).toBeFocused();
        await expect(page.locator('.header-preference-controls')).toBeHidden();
      }
      await page.screenshot({ path: `artifacts/header-preferences/${shell}-${viewport.width}.png` });
    }
    await page.setViewportSize({ width: 1600, height: 900 });
  }
  for (
    let attempt = 0;
    (await appearance.getAttribute('data-appearance')) !== 'cockpit' && attempt < 3;
    attempt++
  )
    await appearance.click();
  await page.locator('.sidebar nav').getByRole('button', { name: 'قسم المشتريات', exact: true }).click();
  await expect(page.locator('.purchase-divider-info em').first()).toHaveText('مُرحّل');
  for (const theme of ['light', 'dark']) {
    if ((await page.locator('html').getAttribute('data-theme')) !== theme)
      await page.locator('.header-preference-controls .theme-toggle:not(.shell-appearance-toggle)').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.locator('.purchase-divider-info b').first()).toHaveCSS(
      'color',
      theme === 'light' ? 'rgb(23, 38, 59)' : 'rgb(242, 240, 232)',
    );
    await expect(page.locator('.purchase-divider-info em').first()).toHaveCSS('color', theme === 'light' ? 'rgb(23, 38, 59)' : 'rgb(242, 240, 232)');
    await page.locator('.purchase-register').evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.screenshot({ path: `artifacts/header-preferences/finalized-${theme}.png` });
  }
  await page.locator('.header-preference-controls .language-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('.header-preference-controls')).toBeVisible();
  await page.locator('.header-preference-controls .language-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  const employeeContext = await browser.newContext({ viewport: { width: 1280, height: 600 } });
  await employeeContext.addCookies([
    { name: 'abdo_session', value: createSession(db, collector.id, '1', 12).token, url: base },
  ]);
  await employeeContext.addInitScript(() => localStorage.setItem('abdo-shell-appearance', 'cockpit'));
  const employeePage = await employeeContext.newPage();
  await employeePage.goto(base + '/erp');
  await expect(employeePage.locator('.header-preference-controls')).toBeVisible({ timeout: 30000 });
  await expect(employeePage.locator('.sidebar-controls button')).toHaveCount(1);
  await expect(employeePage.locator('.sidebar nav button.locked').first()).toBeDisabled();
  assert.ok(
    await employeePage.locator('.sidebar').evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    'Employee locks preserve compact navigation without enabling restricted sections',
  );
  await employeeContext.close();
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  assert.equal(state(), before);
  console.log(
    'PASS header controls: ten sections, three appearances, desktop/sidebar fit, phone disclosure and Escape, real theme/appearance/language switching, legible finalized dates, no financial writes.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
