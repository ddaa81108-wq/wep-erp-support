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

const { db, admin, collector } = collectionFixture();
db.prepare('UPDATE users SET is_owner=1,password_hash=? WHERE id=?').run(
  await hashPassword('SyntheticAccount123!'),
  admin.id,
);
const directory = mkdtempSync(join(tmpdir(), 'erp-private-ui-'));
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
mkdirSync('artifacts/personal-vault', { recursive: true });
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext({
    viewport: { width: 1500, height: 1000 },
    acceptDownloads: true,
  });
  await context.addCookies([
    { name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base },
  ]);
  const page = await context.newPage(),
    errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install();
  await page.addInitScript(() => {
    Reflect.set(window, '__privateNetworkErrors', 0);
    window.addEventListener('abdo:internet-unavailable', () => {
      Reflect.set(
        window,
        '__privateNetworkErrors',
        Number(Reflect.get(window, '__privateNetworkErrors')) + 1,
      );
    });
  });
  await page.goto(base + '/erp');
  const launcher = page.getByRole('button', { name: 'خاص', exact: true });
  for (const section of [
    'قسم ديون العملاء',
    'قسم ديون الشركات',
    'أمانات ليبية',
    'أمانات مصرية',
    'قسم استلامات الديون',
    'صفحة المصراوية',
    'قسم المشتريات',
    'الخزينة',
    'التقارير الذكية',
    'الإعدادات',
  ]) {
    await page.locator('.sidebar nav').getByRole('button', { name: section, exact: true }).click();
    await expect(launcher).toBeVisible();
  }
  await page.locator('.sidebar nav').getByRole('button', { name: 'قسم ديون العملاء', exact: true }).click();
  const appearance = page.locator('.shell-appearance-toggle');
  for (const shell of ['cockpit', 'original', '03']) {
    await page.setViewportSize({ width: 1500, height: 1000 });
    for (
      let attempt = 0;
      (await appearance.getAttribute('data-appearance')) !== shell && attempt < 3;
      attempt++
    )
      await appearance.click();
    await expect(appearance).toHaveAttribute('data-appearance', shell);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      for (const width of [1500, 1024, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await expect(launcher).toBeVisible();
        // Compare the launcher states only after the responsive shell transition settles.
        await page.evaluate(async () => {
          await Promise.all(
            document
              .getAnimations()
              .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
              .map((animation) => animation.finished.catch(() => {})),
          );
        });
        const overlap = await page.locator('.utility-search-group').evaluate((group) => {
          const boxes = [...group.children].map((el) => el.getBoundingClientRect());
          return boxes.some((a, i) =>
            boxes.some(
              (b, j) =>
                i < j &&
                Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
                Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1,
            ),
          );
        });
        assert.equal(overlap, false, `${shell}/${theme}/${width}: header controls must not overlap`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false);
        const before = await page.locator('.notification-center').boundingBox();
        await launcher.evaluate((el) => {
          el.style.display = 'none';
        });
        const without = await page.locator('.notification-center').boundingBox();
        await page.locator('.personal-vault-launcher:not(.personal-expense-launcher)').evaluate((el) => {
          el.style.removeProperty('display');
        });
        assert.ok(
          Math.abs(before!.x - without!.x) < 1,
          `private launcher does not displace notifications: ${shell}/${theme}/${width} ${JSON.stringify({ before, without })}`,
        );
      }
    }
  }
  await page.setViewportSize({ width: 1500, height: 1000 });
  await launcher.click();
  const gate = page.locator('.pv-gate'),
    overlay = page.locator('.personal-vault-overlay');
  await gate.locator('[name=accountPassword]').fill('SyntheticAccount123!');
  await gate.locator('[name=password]').fill('SyntheticPrivate123!');
  await gate.locator('[name=confirmPassword]').fill('SyntheticPrivate123!');
  await gate.getByRole('button', { name: 'إنشاء المساحة الخاصة', exact: true }).click();
  await expect(page.locator('.pv-ledger-panel')).toBeVisible();
  await expect(page.locator('.pv-recovery')).toBeVisible();
  const recoveryDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'تنزيل مفتاح الاسترداد' }).click();
  assert.equal((await recoveryDownload).suggestedFilename(), 'private-recovery-key.txt');
  await page.getByRole('button', { name: 'حفظته في مكان آمن' }).click();
  const ledgerPosition = await page.locator('.pv-ledger-panel').boundingBox(),
    headerPosition = await page.locator('.pv-header').boundingBox();
  assert.ok(
    ledgerPosition!.y < headerPosition!.y + headerPosition!.height + 25,
    'ledger starts directly below the page header',
  );
  assert.equal(
    await page
      .locator('.pv-workspace')
      .evaluate((el) => el.firstElementChild?.classList.contains('pv-ledger-panel')),
    true,
  );
  await expect(page.locator('.pv-entry-form')).toHaveCount(0);
  assert.ok(
    (await page.locator('.pv-totals').boundingBox())!.height < 110,
    'clear totals remain under the ledger',
  );
  await page.getByRole('button', { name: 'إضافة مصروف', exact: true }).click();
  await expect(page.locator('.pv-expense-dialog')).toBeVisible();
  const entry = page.locator('.pv-entry-form');
  await entry.locator('[name=date]').fill('2026-09-01T10:00');
  await entry.locator('[name=reason]').fill('مصروف شخصي تجريبي أول');
  await entry.locator('[name=egp]').fill('100.25');
  await entry.locator('[name=rate]').fill('10');
  // Commit reaches the server, but the first response is lost; the same form retry must replay.
  let dropped = false;
  await page.route('**/api/personal-vault/entries', async (route) => {
    if (route.request().method() === 'POST' && !dropped) {
      dropped = true;
      await route.fetch();
      await route.abort('failed');
    } else await route.continue();
  });
  await entry.getByRole('button', { name: 'حفظ المصروف', exact: true }).click();
  await expect(page.locator('.pv-notice')).toContainText('لم يصل تأكيد الحفظ');
  await expect(entry.locator('[name=egp]')).toBeDisabled();
  await page.getByRole('button', { name: 'التحقق من الحفظ', exact: true }).click();
  await expect(page.locator('.pv-panel').first().locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('.pv-totals')).toContainText('100.25');
  await page.unroute('**/api/personal-vault/entries');
  await page.locator('.pv-panel').first().getByRole('button', { name: 'تعديل', exact: true }).click();
  await entry.locator('[name=egp]').fill('200');
  await entry.getByRole('button', { name: 'حفظ التعديل', exact: true }).click();
  await expect(page.locator('.pv-totals')).toContainText('200.00');
  await expect(page.locator('.pv-totals')).toContainText('20.000');
  await expect(page.locator('.pv-panel').nth(1)).toContainText('2026-10'); // empty completed month retained
  await page.locator('.pv-doc-form input[type=file]').setInputFiles({
    name: 'اختبار-خاص.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Synthetic private document'),
  });
  await page.getByRole('button', { name: 'رفع الملف', exact: true }).click();
  await expect(page.locator('.pv-documents')).toContainText('اختبار-خاص.txt');
  const fileDownload = page.waitForEvent('download');
  await page.locator('.pv-documents').getByRole('button', { name: 'تنزيل', exact: true }).click();
  assert.equal((await fileDownload).suggestedFilename(), 'اختبار-خاص.txt');
  await page.locator('.pv-doc-form input[type=file]').setInputFiles({
    name: 'private-image.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXioAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await page.getByRole('button', { name: 'رفع الملف', exact: true }).click();
  await expect(page.locator('.pv-documents')).toContainText('private-image.png');
  await page.getByRole('button', { name: 'معاينة', exact: true }).click();
  await expect(page.locator('.pv-image img')).toBeVisible();
  await expect
    .poll(() => page.locator('.pv-image img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(1);
  await page.getByRole('button', { name: 'إغلاق المعاينة', exact: true }).click();
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    for (const width of [1500, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await overlay.evaluate((el) => {
        el.scrollTop = 0;
      });
      assert.equal(
        await overlay.evaluate((el) => el.scrollWidth > el.clientWidth + 2),
        false,
        `${theme}/${width}: outer overflow`,
      );
      await page.screenshot({ path: `artifacts/personal-vault/${theme}-${width}.png` });
    }
  }
  const storage = await page.evaluate(() =>
    JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }),
  );
  for (const text of ['SyntheticPrivate123', 'مصروف شخصي تجريبي', 'اختبار-خاص.txt'])
    assert.equal(storage.includes(text), false);
  await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);
  await launcher.click();
  await expect(page.locator('.pv-gate [name=password]')).toBeVisible();
  await expect(overlay).not.toContainText('مصروف شخصي تجريبي');
  await page.locator('.pv-gate [name=password]').fill('SyntheticPrivate123!');
  await page.getByRole('button', { name: 'فتح المساحة', exact: true }).click();
  await expect(page.locator('.pv-totals')).toContainText('200.00');
  await page.getByRole('button', { name: 'إضافة مصروف', exact: true }).click();
  await entry.locator('[name=reason]').fill('مصروف سيُحذف — تجريبي');
  await entry.locator('[name=egp]').fill('24');
  await entry.locator('[name=rate]').fill('24');
  await entry.getByRole('button', { name: 'حفظ المصروف', exact: true }).click();
  await expect(page.locator('.pv-totals')).toContainText('224.00');
  page.once('dialog', (dialog) => dialog.accept());
  await page
    .locator('.pv-panel')
    .first()
    .locator('tbody tr')
    .filter({ hasText: 'مصروف سيُحذف' })
    .getByRole('button', { name: 'حذف', exact: true })
    .click();
  await expect(page.locator('.pv-totals')).toContainText('200.00');
  await page.clock.fastForward(120_001);
  await expect(overlay).toHaveCount(0);
  await launcher.click();
  await page.locator('.pv-gate [name=password]').fill('SyntheticPrivate123!');
  await page.getByRole('button', { name: 'فتح المساحة', exact: true }).click();
  await expect(page.locator('.pv-totals')).toContainText('200.00');
  // Simulate the exact visibility event produced when the browser hides this tab.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(overlay).toHaveCount(0);
  assert.deepEqual(errors, []);
  assert.equal(
    await page.evaluate(() => Reflect.get(window, '__privateNetworkErrors')),
    0,
    'private retries and locks must not signal false ERP network instability',
  );
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  });
  await launcher.click();
  await page.locator('.pv-gate [name=password]').fill('SyntheticPrivate123!');
  await page.getByRole('button', { name: 'فتح المساحة', exact: true }).click();
  await expect(page.locator('.pv-totals')).toContainText('200.00');
  db.prepare('UPDATE users SET is_owner=0 WHERE id=?').run(admin.id);
  await page.keyboard.press('Shift');
  await expect(overlay).toHaveCount(0); // revoked ownership must hide already loaded private data too
  const employeeContext = await browser.newContext();
  await employeeContext.addCookies([
    { name: 'abdo_session', value: createSession(db, collector.id, '1', 12).token, url: base },
  ]);
  const employeePage = await employeeContext.newPage();
  await employeePage.goto(base + '/erp');
  await expect(employeePage.getByRole('button', { name: 'خاص', exact: true })).toHaveCount(0);
  const limitedContext = await browser.newContext();
  await limitedContext.addCookies([
    { name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base },
  ]);
  const limitedPage = await limitedContext.newPage();
  await limitedPage.goto(base + '/erp');
  await expect(limitedPage.locator('.dashboard-utility-bar')).toBeVisible();
  await expect(limitedPage.getByRole('button', { name: 'خاص', exact: true })).toHaveCount(0);
  console.log(
    'Private vault UI: owner setup, lost-response replay, edit, delete, monthly comparison, document download and image preview, 10 layouts, secret storage isolation, Escape, idle and hidden-tab locks passed.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  db.close();
  rmSync(directory, { recursive: true, force: true });
}
