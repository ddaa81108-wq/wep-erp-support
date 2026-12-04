import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { hashPassword } from '../src/server/security/password.ts';
import { collectionFixture } from './helpers/collectionFixture.ts';

const { db, admin } = collectionFixture();
db.prepare('UPDATE users SET is_owner=1,password_hash=? WHERE id=?').run(
  await hashPassword('SyntheticAccount123!'),
  admin.id,
);
const directory = mkdtempSync(join(tmpdir(), 'erp-quick-ui-'));
const server = createApp(
  db,
  loadConfig({
    databasePath: ':memory:',
    personalVaultDirectory: directory,
    internetRequired: false,
    publicOrigin: '',
    secureCookie: false,
  }),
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
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(base + '/erp');
  const add = page.getByRole('button', { name: 'إضافة مصروف سريع', exact: true });
  await add.click();
  await expect(page.getByRole('button', { name: 'فتح القسم للتفعيل' })).toBeVisible();
  await page.getByRole('button', { name: 'فتح القسم للتفعيل' }).click();
  const gate = page.locator('.pv-gate');
  await gate.locator('[name=accountPassword]').fill('SyntheticAccount123!');
  await gate.locator('[name=password]').fill('SyntheticPrivate123!');
  await gate.locator('[name=confirmPassword]').fill('SyntheticPrivate123!');
  await gate.getByRole('button', { name: 'إنشاء المساحة الخاصة', exact: true }).click();
  await expect(page.locator('.pv-recovery')).toBeVisible();
  await page.getByRole('button', { name: 'حفظته في مكان آمن' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.personal-vault-overlay')).toHaveCount(0);
  await add.click();
  const panel = page.locator('.pv-quick-panel');
  await expect(panel.locator('[name=egp]')).toBeVisible();
  assert.equal(await panel.locator('[type=password]').count(), 0);
  assert.equal(await panel.locator('datalist option').count(), 0);
  await panel.locator('[name=reason]').fill('Synthetic quick entry');
  await panel.locator('[name=egp]').fill('100');
  await panel.locator('[name=rate]').fill('10');
  let lost = true;
  await page.route('**/api/personal-vault/quick-entry', async (route) => {
    const response = await route.fetch();
    if (lost) {
      lost = false;
      await route.abort('failed');
    } else await route.fulfill({ response });
  });
  await panel.getByRole('button', { name: 'حفظ المصروف', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'التحقق من الحفظ' })).toBeVisible();
  await panel.getByRole('button', { name: 'التحقق من الحفظ' }).click();
  await expect(panel.getByRole('status')).toHaveText('تم حفظ المصروف في القسم الخاص.');
  await expect(panel.locator('[name=egp]')).toHaveValue('');
  await panel.locator('[name=currency]').selectOption('LYD');
  await panel.locator('[name=lyd]').fill('5');
  await panel.locator('[name=rate]').fill('10');
  await panel.locator('[name=reason]').fill('Synthetic LYD');
  await panel.getByRole('button', { name: 'حفظ المصروف', exact: true }).click();
  await expect(panel.locator('[name=egp]')).toHaveValue('');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'خاص', exact: true }).click();
  await expect(gate.locator('[name=password]')).toBeVisible();
  await gate.locator('[name=password]').fill('SyntheticPrivate123!');
  await gate.locator('button[type=submit]').click();
  await expect(page.locator('.pv-ledger-panel tbody tr')).toHaveCount(2);
  await page.keyboard.press('Escape');
  const appearance = page.locator('.shell-appearance-toggle');
  for (const shell of ['cockpit', 'original', '03']) {
    await page.setViewportSize({ width: 1500, height: 1000 });
    for (let i = 0; (await appearance.getAttribute('data-appearance')) !== shell && i < 3; i++)
      await appearance.click();
    for (const theme of ['light', 'dark']) {
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      for (const width of [1500, 1024, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await expect(add).toBeVisible();
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2),
          false,
          `${shell}/${theme}/${width} overflow`,
        );
      }
    }
  }
  await page.setViewportSize({ width: 1500, height: 1000 });
  await add.click();
  mkdirSync('artifacts/personal-vault', { recursive: true });
  await page.screenshot({ path: 'artifacts/personal-vault/quick-expense.png' });
  assert.deepEqual(errors, []);
  console.log(
    'Quick expense UI passed: one-time activation, locked history, EGP/LYD, lost-response replay exactly once, 24 responsive theme layouts.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  db.close();
  rmSync(directory, { recursive: true, force: true });
}
