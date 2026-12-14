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
const directory = mkdtempSync(join(tmpdir(), 'private-scroll-'));
const store = new PersonalVaultStore(directory),
  access = new PersonalVaultAccess(store);
const opened = await access.setup(admin, 'SyntheticPrivate123!'),
  grant = access.require(admin, opened.token);
for (let i = 0; i < 32; i++)
  await savePrivateExpense(store, grant, {
    requestId: randomUUID(),
    reason: `مصروف اختبار ${i + 1}`,
    egp: String(100 + i),
    rate: '10',
    occurredAt: new Date(Date.UTC(2026, 8, 1 + i, 10)).toISOString(),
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
mkdirSync('artifacts/personal-scroll', { recursive: true });
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext();
  await context.addCookies([
    { name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base },
  ]);
  const page = await context.newPage(),
    errors: string[] = [],
    writes: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.url().includes('/personal-vault/entries') && request.method() !== 'GET')
      writes.push(request.url());
  });
  await page.goto(base + '/erp');
  for (const theme of ['light', 'dark'])
    for (const width of [1500, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      const section = page.getByRole('button', { name: 'المصاريف الشخصية', exact: true });
      const menu = page.getByRole('button', { name: 'فتح القائمة الرئيسية', exact: true });
      if (await menu.isVisible()) await menu.click();
      await section.click();
      const password = page.locator('.pv-gate [name=password]');
      if (!(await page.locator('.pv-totals').count())) {
        await expect(password.or(page.locator('.pv-totals')).first()).toBeVisible();
        if (await password.isVisible()) {
          await password.fill('SyntheticPrivate123!');
          await page.getByRole('button', { name: 'فتح المساحة', exact: true }).click();
        }
      }
      await expect(page.locator('.pv-totals')).toContainText('3,696.00');
      await expect(page.locator('.pv-totals')).toContainText('369.600');
      const viewport = page.locator('.pv-ledger-panel>.pv-table-wrap');
      assert.ok(
        await viewport.evaluate(
          (el) => el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 3,
        ),
        `${theme}/${width}: opens at newest rows`,
      );
      await expect(page.locator('.pv-ledger-panel tbody tr').last()).toContainText('مصروف اختبار 32');
      const top = await page.locator('.pv-ledger-panel thead th').first().boundingBox(),
        footer = await page.locator('.pv-totals td').first().boundingBox();
      const aligned = await page.locator('.pv-ledger-panel table').evaluate((table) => {
        const headers = table.querySelectorAll('thead th'),
          totals = table.querySelectorAll('tfoot td');
        return [
          [2, 1],
          [4, 3],
          [5, 4],
          [6, 5],
        ].every(
          ([h, t]) =>
            Math.abs(headers[h].getBoundingClientRect().x - totals[t].getBoundingClientRect().x) < 2 &&
            Math.abs(headers[h].getBoundingClientRect().width - totals[t].getBoundingClientRect().width) < 2,
        );
      });
      assert.ok(aligned, 'each total aligns with its own currency column');
      await viewport.evaluate((el) => {
        el.scrollTop = 0;
      });
      assert.ok(
        Math.abs((await page.locator('.pv-ledger-panel thead th').first().boundingBox())!.y - top!.y) < 2,
        'header stays fixed',
      );
      assert.ok(
        Math.abs((await page.locator('.pv-totals td').first().boundingBox())!.y - footer!.y) < 2,
        'totals stay fixed',
      );
      await viewport.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      assert.equal(
        await page.locator('.personal-vault-overlay').evaluate((el) => el.scrollWidth > el.clientWidth + 2),
        false,
      );
      await page.screenshot({ path: `artifacts/personal-scroll/${theme}-${width}.png` });
      await page.getByRole('button', { name: 'إضافة مصروف', exact: true }).click();
      await expect(page.locator('.pv-expense-dialog')).toBeVisible();
      assert.equal(
        await page.locator('.pv-expense-dialog').evaluate((el) => el.contains(document.activeElement)),
        true,
      );
      assert.ok((await page.locator('.pv-expense-dialog').boundingBox())!.width <= width - 28);
      await page.getByRole('button', { name: 'إغلاق نموذج المصروف', exact: true }).click();
      await expect(page.locator('.pv-expense-dialog')).toHaveCount(0);
      if (await menu.isVisible()) await menu.click();
      await page.locator('.sidebar nav').getByRole('button', { name: 'قسم ديون العملاء', exact: true }).click();
      await expect(page.locator('.personal-vault-section')).toHaveCount(0);
    }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  console.log(
    'PASS: 32 real synthetic expenses; newest rows on open, sticky header/footer, four aligned currency totals, add dialog and 10 light/dark layouts; no financial writes.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  db.close();
  rmSync(directory, { recursive: true, force: true });
}
