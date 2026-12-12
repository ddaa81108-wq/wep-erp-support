import { prepareTransferCompletion, cancelTransferFromRow } from './helpers/vodafoneUiActions.ts';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { setRate, submitRequest } from '../src/server/vodafone/commands.ts';
import { profile } from '../src/server/vodafone/reads.ts';
const { db, admin, clients } = await vodafoneFixture();
setRate(db, admin, { tier: 2, rate: '5', expectedVersion: 0 }, 'ui');
setRate(db, admin, { tier: 3, rate: '6.25', expectedVersion: 0 }, 'ui');
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
);
await listen(server, '127.0.0.1', 0);
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
const browser = await chromium.launch(),
  shots = resolve('artifacts/vodafone-mobile');
mkdirSync(shots, { recursive: true });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } }),
    manager = await browser.newContext({ viewport: { width: 1450, height: 1000 } });
  for (const [ctx, user] of [
    [context, clients[0]],
    [manager, admin],
  ] as const)
    await ctx.addCookies([
      { name: user.accountType === 'vodafone_customer' ? 'abdo_vodafone_session' : 'abdo_session', value: createSession(db, user.id, '1', 12).token, url: base },
    ]);
  const p = await context.newPage(),
    a = await manager.newPage(),
    errors: string[] = [];
  for (const page of [p, a]) page.on('pageerror', (e) => errors.push(e.message));
  await a.goto(base + '/erp');
  await a.getByRole('button', { name: 'استلامات تحويلات فودافون كاش', exact: true }).click();
  await a.getByRole('button', { name: 'سعر التحويل', exact: true }).click();
  await expect(a.getByRole('heading', { name: 'ثلاثة مستويات لأسعار العملاء' })).toBeVisible();
  await expect(a.locator('[name^=rate-]')).toHaveCount(3);
  await a.locator('[name=rate-2]').fill('5.1');
  await a
    .locator('form')
    .filter({ has: a.locator('[name=rate-2]') })
    .getByRole('button', { name: 'اعتماد السعر', exact: true })
    .click();
  await expect(a.locator('form').filter({ has: a.locator('[name=rate-2]') })).toContainText('5.1');
  await a.screenshot({ path: resolve(shots, 'admin-levels.png') });
  await a.getByRole('button', { name: 'حسابات العملاء', exact: true }).click();
  await a.getByLabel('مستوى سعر عميل الاختبار 0', { exact: true }).selectOption('2');
  await expect(a.getByLabel('مستوى سعر عميل الاختبار 0', { exact: true })).toHaveValue('2');
  await expect(a.getByLabel('مستوى سعر العميل', { exact: true })).toBeVisible();
  await a.screenshot({ path: resolve(shots, 'admin-account-tier.png') });
  await p.goto(base + '/vodafone');
  await expect(p.locator('.vf-client-rate strong')).toContainText('5.1');
  const me = await (await context.request.get(base + '/api/vodafone/me', { headers: { 'x-abdo-portal': 'vodafone' } })).json();
  assert.ok(!JSON.stringify(me.data).includes('priceTier'));
  assert.ok(!(await p.locator('body').innerText()).includes('المستوى'));
  await p.locator('[name=phone]').fill('٠١٠١٢٣٤٥٦٧٨');
  await p.locator('[name=amountEgp]').fill('1020');
  await expect(p.locator('[name=amountLyd]')).toHaveValue('200');
  await p.locator('[name=amountLyd]').fill('1000');
  await expect(p.locator('[name=amountEgp]')).toHaveValue('5100');
  await p.locator('[name=amountEgp]').fill('1000');
  await expect(p.locator('[name=amountLyd]')).toHaveValue('196');
  // No leaking rounded LYD back into Egyptian input: executor receives the original 1000.
  for (const theme of ['light', 'dark']) {
    await p.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await p.screenshot({
      path: resolve(shots, 'transfer-' + theme + '.png'),
      animations: 'disabled',
      fullPage: true,
    });
  }
  let lost = true;
  await p.route('**/api/vodafone/requests', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const result = await route.fetch();
    if (lost) {
      lost = false;
      await route.abort('failed');
    } else await route.fulfill({ response: result });
  });
  await p.getByRole('button', { name: 'إرسال الحوالة', exact: true }).click();
  await expect(p.getByRole('button', { name: 'التحقق من الحفظ', exact: true })).toBeVisible();
  assert.equal(db.prepare('SELECT count(*) n FROM vf_requests').get()!.n, 1);
  await p.reload();
  await p.getByRole('button', { name: 'التحقق من الحفظ', exact: true }).click();
  await expect(p.getByRole('button', { name: 'التحقق من الحفظ', exact: true })).toHaveCount(0);
  assert.equal(db.prepare('SELECT count(*) n FROM vf_requests').get()!.n, 1);
  const request = db.prepare('SELECT * FROM vf_requests').get()!;
  assert.equal(request.egp_units, 1000);
  assert.equal(request.lyd_units, 196);
  await expect(p.locator('.vf-latest')).toContainText('بانتظار الإدارة');
  await a.getByRole('button', { name: 'حوالات فودافون', exact: true }).click();
  const row = a.locator('.vf-request');
  await expect(row).toContainText('1,000');
  await expect(row).toContainText('196');
  await expect(row).toContainText('5.1');
  const dialog = a.getByRole('dialog', { name: 'مراجعة طلب فودافون' });
  await row.getByRole('button', { name: 'بدء التنفيذ', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(p.locator('.vf-latest .vf-tracking-title')).toContainText('جارٍ التنفيذ');
  const editor = await prepareTransferCompletion(a, row, '1234');
  await editor.getByRole('button', { name: 'تأكيد نجاح الحوالة', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(p.locator('.vf-customer-balance')).toContainText('96');
  await expect(p.locator('.vf-latest')).toContainText('تمت العملية');
  await p.getByRole('button', { name: 'اطّلع على الوصل', exact: true }).click();
  const completionReceipt = p.getByRole('dialog', { name: 'وصل العملية', exact: true });
  await expect(completionReceipt.getByRole('img')).toBeVisible();
  await completionReceipt.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await p.getByRole('button', { name: 'متابعة العمليات ←', exact: true }).click();
  await p.locator('.vf-latest-progress summary').first().click();
  const mobileTracking = p.locator('.vf-latest-progress ol').first();
  await expect(mobileTracking).toHaveCSS('flex-direction', 'column');
  await expect(p.locator('.vf-latest-list')).toHaveCSS('max-height', 'none');
  await p.getByRole('button', { name: 'السجل', exact: true }).click();
  await expect(p.locator('.vf-mobile-history-card:visible')).toHaveCount(1);
  await expect(p.getByRole('button', { name: 'الوصل / مشاركة', exact: true })).toBeVisible();
  await p.locator('.vf-mobile-history-card:visible').getByRole('button', { name: 'متابعة العملية', exact: true }).click();
  await expect(p.locator('.vf-mobile-history-card:visible .vf-tracking')).toContainText('تم اعتماد العملية');
  for (const theme of ['light', 'dark']) {
    await p.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await p.screenshot({
      path: resolve(shots, 'history-' + theme + '.png'),
      fullPage: true,
      animations: 'disabled',
    });
  }
  await p.getByRole('button', { name: 'كشف الحساب', exact: true }).click();
  await expect(p.locator('.vf-account-statement')).toBeVisible();
  for (const theme of ['light', 'dark']) {
    await p.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await p.screenshot({
      path: resolve(shots, 'deposit-' + theme + '.png'),
      fullPage: true,
      animations: 'disabled',
    });
  }
  submitRequest(
    db,
    clients[0],
    { requestId: 'mobile-legacy-payment', kind: 'payment', amountLyd: 96 },
    'test',
  );
  assert.equal(profile(db, clients[0]).balanceUnits, 96);
  await a.reload();
  await a.getByRole('button', { name: 'استلامات تحويلات فودافون كاش', exact: true }).click({ timeout: 15_000 });
  await a.getByRole('button', { name: 'طلبات الإيداع السابقة', exact: true }).click();
  await a.getByRole('button', { name: 'مراجعة الطلب', exact: true }).click();
  await dialog.locator('input[type=checkbox]').check();
  await dialog.getByRole('button', { name: 'اعتماد السداد', exact: true }).click();
  await expect(p.locator('.vf-customer-balance')).toContainText('الرصيد صفر');
  await p.getByRole('button', { name: 'حوالة جديدة', exact: true }).click();
  await p.locator('[name=phone]').fill('01111111111');
  await p.locator('[name=amountLyd]').fill('50');
  await p.getByRole('button', { name: 'إرسال الحوالة', exact: true }).click();
  await a.getByRole('button', { name: 'حوالات فودافون', exact: true }).click();
  const cancelRow = a.locator('.vf-request').filter({ hasText: '01111111111' });
  await cancelTransferFromRow(a, cancelRow, 'الرقم غير صحيح');
  await expect(p.locator('.vf-latest')).toContainText('لم تُنفذ الحوالة');
  for (const theme of ['light', 'dark'])
    for (const width of [320, 360, 390, 430, 768, 1366]) {
      await p.setViewportSize({ width, height: 900 });
      await p.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      for (const tab of ['حوالة جديدة', 'كشف الحساب', 'السجل']) {
        await p.getByRole('button', { name: tab, exact: true }).click();
        assert.equal(
          await p.locator('.vf-portal').evaluate((el) => el.scrollWidth > el.clientWidth + 2),
          false,
          `${theme}/${width}/${tab}`,
        );
        if (tab === 'حوالة جديدة') await expect(p.locator('.vf-latest')).toContainText('لم تُنفذ الحوالة');
      }
    }
  assert.deepEqual(errors, []);
  console.log(
    'PASS: admin three prices and account tier; bidirectional exact EGP/LYD floor; lost reply+reload replay once; stages pending/executing/success/cancel; deposit approval; 36 theme/viewport/page checks; no browser errors.',
  );
} finally {
  await browser.close();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
}
