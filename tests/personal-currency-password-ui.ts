import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { collectionFixture } from './helpers/collectionFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { PersonalVaultStore } from '../src/server/personalVault/store.ts';
import { PersonalVaultAccess } from '../src/server/personalVault/access.ts';
import { savePrivateExpense } from '../src/server/personalVault/ledger.ts';

const { db, admin } = collectionFixture();
admin.isOwner = true;
db.prepare('UPDATE users SET is_owner=1 WHERE id=?').run(admin.id);
const directory = mkdtempSync(join(tmpdir(), 'private-currency-ui-'));
const store = new PersonalVaultStore(directory),
  access = new PersonalVaultAccess(store);
const opened = await access.setup(admin, 'SyntheticPrivate123!');
await savePrivateExpense(store, access.require(admin, opened.token), {
  requestId: randomUUID(),
  reason: 'وقود السيارة',
  egp: '100',
  rate: '10',
  occurredAt: '2026-10-01T10:00:00+02:00',
});
access.close();
store.close();
const server = createApp(
  db,
  loadConfig({
    databasePath: ':memory:',
    personalVaultDirectory: directory,
    internetRequired: false,
    secureCookie: false,
    publicOrigin: '',
  }),
);
const browser = await chromium.launch();
mkdirSync('artifacts/personal-currency', { recursive: true });
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await context.addCookies([
    { name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base },
  ]);
  const page = await context.newPage(),
    errors: string[] = [],
    writes: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.url().includes('/personal-vault/entries') && request.method() !== 'GET')
      writes.push(request.method());
  });
  await page.goto(base + '/erp');
  const launch = page.getByRole('button', { name: 'خاص', exact: true });
  async function unlock(password: string) {
    await launch.click();
    await page.locator('.pv-gate [name=password]').fill(password);
    await page.getByRole('button', { name: 'فتح المساحة', exact: true }).click();
    await expect(page.locator('.pv-ledger-panel')).toBeVisible();
  }
  await unlock('SyntheticPrivate123!');
  const beforeHeadings = await page.locator('.pv-ledger-panel thead th').allTextContents();
  await page.getByRole('button', { name: 'إضافة مصروف', exact: true }).click();
  const form = page.locator('.pv-entry-form');
  await form.locator('[name=reason]').fill('وقود');
  await expect(form.locator('datalist option')).toHaveAttribute('value', 'وقود السيارة');
  await form.locator('[name=reason]').fill('وقود السيارة');
  await form.locator('[name=currency]').selectOption('LYD');
  await form.locator('[name=lyd]').fill('100');
  await form.locator('[name=rate]').fill('5.225');
  await expect(form.locator('output')).toHaveText('522.50 EGP');
  for (const theme of ['light', 'dark'])
    for (const width of [1366, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      assert.equal(
        await page.locator('.pv-expense-dialog').evaluate((el) => el.scrollWidth > el.clientWidth + 2),
        false,
      );
      await expect(form.getByRole('button', { name: 'حفظ المصروف', exact: true })).toBeVisible();
      await page.screenshot({ path: `artifacts/personal-currency/${theme}-${width}.png` });
    }
  await page.setViewportSize({ width: 1366, height: 900 });
  await form.getByRole('button', { name: 'حفظ المصروف', exact: true }).click();
  await expect(page.locator('.pv-expense-dialog')).toHaveCount(0);
  await expect(page.locator('.pv-ledger-panel tbody tr')).toHaveCount(2);
  const row = page.locator('.pv-ledger-panel tbody tr').last();
  await expect(row.locator('td').nth(2)).toHaveText('522.50');
  await expect(row.locator('td').nth(4)).toHaveText('100.000');
  await expect(page.locator('.pv-totals')).toContainText('622.50');
  assert.deepEqual(await page.locator('.pv-ledger-panel thead th').allTextContents(), beforeHeadings);
  assert.deepEqual(writes, ['POST']);
  await row.getByRole('button', { name: 'تعديل', exact: true }).click();
  await expect(form.locator('[name=currency]')).toHaveValue('LYD');
  await expect(form.locator('[name=lyd]')).toHaveValue('100.000');
  await form.locator('[name=reason]').fill('وقود السيارة — تعديل السبب');
  await form.getByRole('button', { name: 'حفظ التعديل', exact: true }).click();
  await expect(page.locator('.pv-expense-dialog')).toHaveCount(0);
  await expect(row.locator('td').nth(4)).toHaveText('100.000');
  const settings = page.locator('.pv-password-settings');
  await settings.locator('summary').click();
  await settings.locator('[name=currentPassword]').fill('SyntheticPrivate123!');
  await settings.locator('[name=password]').fill('Short123');
  await settings.locator('[name=confirmPassword]').fill('Short123');
  await settings.getByRole('button', { name: 'حفظ كلمة المرور وقفل القسم', exact: true }).click();
  await expect(page.locator('.personal-vault-overlay')).toHaveCount(0);
  await unlock('Short123');
  await expect(page.locator('.pv-totals')).toContainText('622.50');
  await expect(page.locator('.pv-ledger-panel tbody tr')).toHaveCount(2);
  assert.deepEqual(errors, []);
  console.log(
    'PASS private reason suggestions, LYD multiplication, unchanged ledger columns/totals, source-preserving edit, six day/night sizes and password change/reopen. Synthetic data only.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
  rmSync(directory, { recursive: true, force: true });
}
