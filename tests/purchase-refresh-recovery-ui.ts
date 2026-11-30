import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { openDatabase } from '../src/server/db/database.ts';
import { fixtureAdmin } from './helpers/financialFixture.ts';
import { listPurchases } from '../src/server/domain/purchaseQueries.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';

const db = openDatabase(':memory:'),
  admin = fixtureAdmin(db);
listPurchases(db, admin, 'al_bayan', null, null);
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', publicOrigin: '', secureCookie: false, internetRequired: false }),
);
const browser = await chromium.launch();
try {
  await listen(server, '127.0.0.1', 0);
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port;
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    reducedMotion: 'reduce',
  });
  await context.addCookies([
    { name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base },
  ]);
  const page = await context.newPage(),
    errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => void dialog.accept());
  await page.goto(base + '/erp');
  await page.locator('.sidebar nav').getByRole('button', { name: 'قسم المشتريات', exact: true }).click();
  await page.locator('[data-new-value]').waitFor();
  let failReads = false,
    armFailure = false,
    writes = 0;
  await page.route('**/api/purchases/al_bayan**', async (route) => {
    if (route.request().method() !== 'GET') {
      writes++;
      const response = await route.fetch();
      if (response.ok() && armFailure) failReads = true;
      await route.fulfill({ response });
    } else if (failReads)
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: false,
          error: { code: 'TEST_REFRESH_FAILED', message: 'خطأ تحديث تجريبي' },
        }),
      });
    else await route.continue();
  });
  const message = page.locator('.purchase-message');
  const editor = page.locator('.purchase-inline-editor');
  await editor.getByLabel('القيمة ج.م', { exact: true }).fill('500');
  await editor.getByLabel('سعر الصرف', { exact: true }).fill('1');
  armFailure = true;
  await editor.getByRole('button', { name: 'اعتماد الصف', exact: true }).click();
  await expect(message).toContainText('تم تأكيد العملية');
  await expect(editor.getByLabel('القيمة ج.م', { exact: true })).toHaveValue('');
  await expect(editor.getByRole('button', { name: 'اعتماد الصف', exact: true })).toBeDisabled();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM purchase_entries').get()!.n, 1);
  assert.equal(writes, 1);
  failReads = false;
  armFailure = false;
  await expect(page.locator('.purchase-row')).toHaveCount(1, { timeout: 15_000 });
  await expect(editor.getByRole('button', { name: 'اعتماد الصف', exact: true })).toBeEnabled();
  assert.equal(writes, 1, 'Recovery never repeats the create request');

  await page.locator('.purchase-row').getByRole('button', { name: 'تعديل', exact: true }).click();
  const editing = page
    .locator('.purchase-inline-editor')
    .filter({ hasNot: page.locator('[data-new-value]') });
  await editing.getByLabel('القيمة ج.م', { exact: true }).fill('600');
  armFailure = true;
  await editing.getByRole('button', { name: 'اعتماد الصف', exact: true }).click();
  await expect(message).toContainText('تم تأكيد العملية');
  assert.equal(db.prepare('SELECT result_units FROM purchase_entries').get()!.result_units, 600);
  failReads = false;
  armFailure = false;
  await expect(page.locator('.purchase-row .purchase-running-balance')).toHaveText('600', {
    timeout: 15_000,
  });
  assert.equal(writes, 2, 'Recovery never repeats the update request');

  armFailure = true;
  await page.getByRole('button', { name: 'ترحيل اليوم', exact: true }).click();
  await expect(message).toContainText('تم تأكيد العملية');
  assert.equal(listPurchases(db, admin, 'al_bayan', null, null).day.previousDebtUnits, 600);
  failReads = false;
  armFailure = false;
  await expect(page.locator('.purchase-divider-value').last()).toHaveText('600', { timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'ترحيل اليوم', exact: true })).toBeEnabled();
  assert.equal(writes, 3, 'Recovery never repeats finalization');
  assert.equal(listPurchases(db, admin, 'al_bayan', null, null).day.totalDebtUnits, 600);
  assert.deepEqual(errors, []);
  console.log(
    'PASS purchase refresh recovery: confirmed create/edit/finalize survive failed reads, refresh automatically, unblock editing and never repeat a write.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
