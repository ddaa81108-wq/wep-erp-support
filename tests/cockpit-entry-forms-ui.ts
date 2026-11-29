import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { cockpitPreviewFixture } from './helpers/cockpitPreviewFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { treasuryDashboard } from '../src/server/domain/treasury.ts';
import { listPurchases } from '../src/server/domain/purchaseQueries.ts';

const { db, admin } = cockpitPreviewFixture();
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', publicOrigin: '', internetRequired: false, secureCookie: false }),
);
const browser = await chromium.launch();
mkdirSync('artifacts/cockpit-entry-forms', { recursive: true });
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
    errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => void d.accept());
  await page.goto(base + '/erp');
  await expect(page.locator('html')).toHaveAttribute('data-royal-shell', 'cockpit', { timeout: 30000 });
  await page.locator('.sidebar nav').getByRole('button', { name: 'الخزينة', exact: true }).click();
  await expect(page.locator('.treasury-panel-head>.treasury-cash-actions')).toBeVisible();
  const cashBefore = treasuryDashboard(db, admin.organizationId).activeCashUnits;
  for (const theme of ['light', 'dark'])
    for (const width of [1600, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 1080 });
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      await page.getByRole('button', { name: 'دخول', exact: true }).click();
      const dialog = page.locator('.treasury-entry-dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveCSS('opacity', '1');
      await expect(page.locator('.modal-backdrop:has(.treasury-entry-dialog)')).toHaveCSS('opacity', '1');
      const bounds = await dialog.boundingBox();
      assert.ok(
        bounds && bounds.y >= 0 && bounds.y + bounds.height <= 1080,
        'Dialog fits fully inside the screen',
      );
      const amount = dialog.getByLabel('القيمة', { exact: true });
      await expect(amount).toBeFocused();
      await amount.fill('125');
      await dialog.getByLabel('البيان', { exact: true }).fill('تجربة معزولة');
      const a = await amount.boundingBox(),
        note = await dialog.getByLabel('البيان', { exact: true }).boundingBox(),
        save = await dialog.getByRole('button', { name: 'حفظ', exact: true }).boundingBox();
      assert.ok(
        a && note && save && note.y > a.y + a.height && save.y > note.y + note.height,
        'Value, description and save are vertical',
      );
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false);
      if (width !== 1024 && width !== 320)
        await page.screenshot({ path: `artifacts/cockpit-entry-forms/cash-${theme}-${width}.png` });
      await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      assert.equal(
        treasuryDashboard(db, admin.organizationId).activeCashUnits,
        cashBefore,
        'Cancel cannot post money',
      );
    }
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await page.locator('.treasury-entry-dialog').getByLabel('القيمة', { exact: true }).fill('125');
  await page.locator('.treasury-entry-dialog').getByLabel('البيان', { exact: true }).fill('اختبار الحفظ');
  await page.locator('.treasury-entry-dialog').getByRole('button', { name: 'حفظ', exact: true }).click();
  await expect(page.locator('.treasury-entry-dialog')).toHaveCount(0);
  assert.equal(treasuryDashboard(db, admin.organizationId).activeCashUnits, cashBefore + 125);
  await page.getByRole('button', { name: 'خروج', exact: true }).click();
  await expect(page.locator('.treasury-entry-dialog h3')).toHaveText('خروج فلوس نشطة');
  await page.locator('.treasury-entry-dialog').getByRole('button', { name: 'إلغاء', exact: true }).click();
  console.log(
    'PASS cash: restored layout actions; vertical dialog, cancel and real save. Two themes × four widths.',
  );
  await page.setViewportSize({ width: 1600, height: 1080 });
  await page.locator('.sidebar nav').getByRole('button', { name: 'قسم المشتريات', exact: true }).click();
  const editor = page.locator('.purchase-inline-editor');
  await editor.getByLabel('نوع آخر', { exact: true }).fill('تجربة إدخال منسق');
  await editor.getByLabel('القيمة ج.م', { exact: true }).fill('520');
  await editor.getByLabel('سعر الصرف', { exact: true }).fill('5.2');
  await editor.getByLabel('المسدد', { exact: true }).fill('40');
  await expect(editor.locator('.calculated').first()).toHaveText('100');
  await expect(editor.locator('.purchase-running-balance')).toHaveText('15,060');
  for (const theme of ['light', 'dark'])
    for (const width of [1600, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 1080 });
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      await editor.scrollIntoViewIfNeeded();
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          document
            .getAnimations()
            .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
            .map((a) => a.finished.catch(() => {})),
        );
      });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false);
      assert.ok(
        await editor.locator('.inline-types button').evaluateAll((nodes) =>
          nodes.every((el, index) => {
            const r = el.getBoundingClientRect(),
              rowPartner = nodes[index % 2 ? index - 1 : index + 1]?.getBoundingClientRect();
            const previous = nodes[index - 2]?.getBoundingClientRect();
            return (
              parseFloat(getComputedStyle(el).borderTopLeftRadius) <= 5 &&
              rowPartner &&
              Math.abs(r.y - rowPartner.y) < 2 &&
              (!previous || r.y >= previous.bottom - 1)
            );
          }),
        ),
        'Type buttons form two rectangular columns',
      );
      assert.ok(
        await page
          .locator('.purchase-metrics b')
          .evaluateAll((nodes) => nodes.every((el) => parseFloat(getComputedStyle(el).fontSize) >= 20)),
        'Summary figures remain prominent at every width',
      );
      assert.ok(
        await page
          .locator('.purchase-register-total>span')
          .evaluateAll((nodes) => nodes.every((el) => parseFloat(getComputedStyle(el).fontSize) >= 18)),
        'Register totals remain readable and compact',
      );
      const typeBox = await editor.locator('.inline-types').boundingBox(),
        valueBox = await editor.getByLabel('القيمة ج.م', { exact: true }).boundingBox();
      assert.ok(
        typeBox && valueBox && typeBox.x > valueBox.x,
        'Financial fields continue beside the type column',
      );
      await expect(page.locator('.purchase-grid-head')).toHaveCount(1);
      await expect(page.locator('.purchase-grid-head')).toHaveCSS('position', 'sticky');
      assert.ok(
        await page
          .locator('.purchase-row>span[data-label]')
          .evaluateAll((nodes) => nodes.every((el) => getComputedStyle(el, '::before').display === 'none')),
        'Saved transactions do not repeat the table heading',
      );
      const headerCells = await page.locator('.purchase-grid-head>span').evaluateAll((nodes) =>
        nodes.map((el) => {
          const r = el.getBoundingClientRect();
          return r.x + r.width / 2;
        }),
      );
      const entryCells = await editor.locator(':scope>span').evaluateAll((nodes) =>
        nodes.map((el) => {
          const r = el.getBoundingClientRect();
          return r.x + r.width / 2;
        }),
      );
      assert.ok(
        headerCells.every((x, index) => Math.abs(x - entryCells[index]) < 3),
        'One shared column track aligns header and entry cells',
      );
      await expect(editor.getByLabel('القيمة ج.م', { exact: true })).toHaveValue('520');
      await expect(editor.getByRole('button', { name: 'اعتماد الصف', exact: true })).toBeVisible();
      if (width !== 1024 && width !== 320)
        await page.screenshot({ path: `artifacts/cockpit-entry-forms/purchase-${theme}-${width}.png` });
    }
  const before = listPurchases(db, admin, 'al_bayan', null, null).day.totalDebtUnits;
  await editor.getByRole('button', { name: 'اعتماد الصف', exact: true }).click();
  await expect(page.locator('.purchase-row').filter({ hasText: 'تجربة إدخال منسق' })).toHaveCount(1);
  assert.equal(listPurchases(db, admin, 'al_bayan', null, null).day.totalDebtUnits, before + 60);
  assert.deepEqual(errors, []);
  console.log(
    'PASS purchases: restored entry layout, retained draft, exact conversion and running debt, real save once. Synthetic data only.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
