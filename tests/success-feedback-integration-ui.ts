import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { accountCardFixture } from './helpers/accountCardFixture.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';

const { db, admin } = accountCardFixture(6);
db.prepare('UPDATE customers SET zero_review_pending=1 WHERE current_balance_units=0').run();
const balances = db.prepare('SELECT id,current_balance_units,version FROM customers ORDER BY id').all();
const server = createApp(db, loadConfig({ databasePath: ':memory:', publicOrigin: '', internetRequired: false, secureCookie: false }));
const browser = await chromium.launch();
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const context = await browser.newContext();
  await context.addCookies([{ name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base }]);
  const page = await context.newPage();
  await page.goto(base + '/erp');
  await page.locator('.sidebar nav').getByRole('button', { name: 'قسم ديون العملاء', exact: true }).click();
  await expect(page.locator('.zero-review-status.pending').first()).toBeVisible();
  await page.clock.install();
  await page.locator('.zero-review-status.pending').first().click();
  await expect(page.locator('.alert.success')).toBeVisible();
  await page.clock.fastForward(4100);
  await expect(page.locator('.alert.success')).toHaveCount(0);
  await page.route('**/api/customers/*/zero-review', route => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'TEST_CONFLICT', message: 'خطأ اختبار؛ لم يتم تأكيد الحفظ' } }) }));
  await page.locator('.zero-review-status.pending').first().click();
  await expect(page.locator('.alert.error')).toBeVisible();
  const error = await page.locator('.alert.error').textContent();
  await page.clock.fastForward(6000);
  await expect(page.locator('.alert.error')).toHaveText(error!);
  assert.deepEqual(db.prepare('SELECT id,current_balance_units,version FROM customers ORDER BY id').all(), balances);
  // Verify both the new-row and inline-edit purchase callback paths.
  await page.locator('.sidebar nav').getByRole('button', { name: 'قسم المشتريات', exact: true }).click();
  const editor = page.locator('.purchase-inline-editor').last();
  await editor.getByLabel('القيمة ج.م', { exact: true }).fill('300');
  await editor.getByLabel('سعر الصرف', { exact: true }).fill('1');
  await editor.getByRole('button', { name: 'اعتماد الصف', exact: true }).click();
  await expect(page.locator('.purchase-message')).toContainText('تم الحفظ');
  await page.clock.fastForward(4100);
  await expect(page.locator('.purchase-message')).toHaveCount(0);
  await page.locator('.purchase-row').last().getByRole('button', { name: 'تعديل', exact: true }).click();
  const edit = page.locator('.purchase-inline-editor').first();
  await edit.getByLabel('القيمة ج.م', { exact: true }).fill('350');
  await edit.getByRole('button', { name: 'اعتماد الصف', exact: true }).click();
  await expect(page.locator('.purchase-message')).toContainText('تم تعديل المعاملة');
  await page.clock.fastForward(4100);
  await expect(page.locator('.purchase-message')).toHaveCount(0);
  await expect(page.locator('.purchase-row .purchase-running-balance').last()).toHaveText('350');
  // A confirmed cash entry still persists after its feedback disappears.
  await page.locator('.sidebar nav').getByRole('button', { name: 'الخزينة', exact: true }).click();
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await page.locator('.treasury-entry-form input[name="amountUnits"]').fill('500');
  await page.locator('.treasury-entry-form input[name="description"]').fill('اختبار مؤقت الرسائل فقط');
  await page.locator('.treasury-entry-form').getByRole('button', { name: 'اعتماد', exact: true }).click();
  await expect(page.locator('.treasury-message')).toContainText('تم اعتماد دخول النقدية');
  const savedBalances = db.prepare('SELECT id,current_balance_units,version FROM customers ORDER BY id').all();
  await page.clock.fastForward(4100);
  await expect(page.locator('.treasury-message')).toHaveCount(0);
  await expect(page.locator('.treasury-ledger')).toContainText('اختبار مؤقت الرسائل فقط');
  assert.deepEqual(db.prepare('SELECT id,current_balance_units,version FROM customers ORDER BY id').all(), savedBalances, 'Expiring the message does not alter the saved financial state');
  console.log('PASS: dashboard, new purchase, inline purchase edit and cash-entry success dismiss after 4 seconds; errors persist; saved transactions and balances remain intact after expiry. Synthetic database only.');
} finally {
  await browser.close(); server.closeRealtimeConnections(); server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve())); db.close();
}
