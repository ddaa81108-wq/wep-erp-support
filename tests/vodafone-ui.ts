import { submitRequest } from '../src/server/vodafone/commands.ts';
import { prepareTransferCompletion } from './helpers/vodafoneUiActions.ts';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { profile } from '../src/server/vodafone/reads.ts';
import { createCustomer } from '../src/server/domain/customers.ts';
const { db, admin, clients, cards } = await vodafoneFixture();
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
);
await listen(server, '127.0.0.1', 0);
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
const browser = await chromium.launch(),
  errors: string[] = [],
  shots = resolve('artifacts/vodafone');
mkdirSync(shots, { recursive: true });
try {
  const adminContext = await browser.newContext({ viewport: { width: 1500, height: 980 } }),
    clientContext = await browser.newContext({ viewport: { width: 390, height: 844 } }),
    otherContext = await browser.newContext();
  for (const [context, user] of [
    [adminContext, admin],
    [clientContext, clients[0]],
    [otherContext, clients[1]],
  ] as const)
    await context.addCookies([
      { name: user.accountType === 'vodafone_customer' ? 'abdo_vodafone_session' : 'abdo_session', value: createSession(db, user.id, '1', 12).token, url: base },
    ]);
  const a = await adminContext.newPage(),
    c = await clientContext.newPage(),
    o = await otherContext.newPage();
  for (const page of [a, c, o]) page.on('pageerror', (e) => errors.push(e.message));
  await Promise.all([a.goto(base + '/erp'), c.goto(base + '/vodafone'), o.goto(base + '/vodafone')]);
  await a.getByRole('button', { name: 'استلامات تحويلات فودافون كاش', exact: true }).click();
  await expect(a.locator('.vf-admin')).toBeVisible();
  await expect(c.locator('.vf-customer-balance')).toContainText('100');
  await c.locator('[name=phone]').fill('01012345678');
  await c.locator('[name=amountLyd]').fill('150');
  await expect(c.locator('[name=amountEgp]')).toHaveValue('783');
  let lost = true;
  await c.route('**/api/vodafone/requests', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const result = await route.fetch();
    if (lost) {
      lost = false;
      await route.abort('failed');
    } else await route.fulfill({ response: result });
  });
  await c.getByRole('button', { name: 'إرسال الحوالة', exact: true }).click();
  await expect(c.getByRole('button', { name: 'التحقق من الحفظ', exact: true })).toBeVisible();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_requests').get()!.n, 1);
  // An expired login during replay is not evidence that the first write failed.
  db.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=?').run(new Date().toISOString(), clients[0].id);
  await c.getByRole('button', { name: 'التحقق من الحفظ', exact: true }).click();
  await expect(c.getByRole('button', { name: 'التحقق من الحفظ', exact: true })).toBeVisible();
  await clientContext.addCookies([
    { name: 'abdo_vodafone_session', value: createSession(db, clients[0].id, '1', 12).token, url: base },
  ]);
  // Reload after losing the reply: the same pending command must survive.
  await c.reload();
  await expect(c.getByRole('button', { name: 'التحقق من الحفظ', exact: true })).toBeVisible();
  await c.getByRole('button', { name: 'التحقق من الحفظ', exact: true }).click();
  await expect(c.getByRole('status')).toContainText('تأكيد');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_requests').get()!.n, 1);
  await expect(a.locator('.vf-request')).toHaveCount(1);
  await expect(o.locator('.vf-request')).toHaveCount(0);
  const notifications = a.getByRole('button', { name: 'الإشعارات', exact: true });
  await notifications.click();
  await expect(a.locator('.notification-panel').getByText('عميل الاختبار 0 — حوالة فودافون كاش', { exact: true })).toBeVisible();
  await notifications.click();
  const editor = await prepareTransferCompletion(a, a.locator('.vf-request'), '1234');
  let lostDecision = true;
  await a.route('**/api/vodafone/admin/requests/*', async (route) => {
    const response = await route.fetch();
    if (lostDecision) {
      lostDecision = false;
      await route.abort('failed');
    } else await route.fulfill({ response });
  });
  await editor.getByRole('button', { name: 'تأكيد نجاح الحوالة' }).click();
  await expect(editor.getByRole('button', { name: 'التحقق من حفظ القرار', exact: true })).toBeVisible();
  await editor.getByRole('button', { name: 'التحقق من حفظ القرار', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(c.locator('.vf-customer-balance')).toContainText('50');
  await c.getByRole('button', { name: 'السجل', exact: true }).click();
  await expect(o.getByRole('button', { name: 'اطّلع على الوصل', exact: true })).toHaveCount(0);
  await expect(c.getByRole('button', { name: 'الوصل / مشاركة', exact: true })).toBeVisible();
  assert.equal(profile(db, clients[0]).balanceUnits, 50);
  // Legacy claims remain reviewable, while customers now read their real ledger.
  submitRequest(db, clients[0], { requestId: 'legacy-ui-payment', kind: 'payment', amountLyd: 30 }, 'test');
  await c.getByRole('button', { name: 'كشف الحساب', exact: true }).click();
  await a.reload();
  await a.getByRole('button', { name: 'استلامات تحويلات فودافون كاش', exact: true }).click({ timeout: 15_000 });
  await a.getByRole('button', { name: 'طلبات الإيداع السابقة', exact: true }).click();
  await expect(a.getByRole('button', { name: 'مراجعة الطلب' })).toHaveCount(1);
  await a.getByRole('button', { name: 'مراجعة الطلب' }).click();
  const dialog = a.getByRole('dialog', { name: 'مراجعة طلب فودافون' });
  await dialog.locator('input[type=checkbox]').check();
  await dialog.getByRole('button', { name: 'اعتماد السداد', exact: true }).click();
  await expect(c.locator('.vf-customer-balance')).toContainText('20');
  assert.equal(profile(db, clients[0]).balanceUnits, 20);
  // Registration via real UI, followed by administrative approval and live activation.
  const card = String(
    (
      createCustomer(
        db,
        admin,
        { name: 'عميل تسجيل تجريبي', openingBalance: 75, requestId: 'vf-ui-third-card' },
        'test',
      ).body.customer as { id: string }
    ).id,
  );
  await a.getByRole('button', { name: 'حسابات العملاء', exact: true }).click();
  await a.getByRole('textbox', { name: 'البحث عن كارت العميل' }).fill('عميل تسجيل تجريبي');
  await a.getByRole('button', { name: 'بحث الكروت', exact: true }).click();
  await a.getByLabel('الكارت المرتبط', { exact: true }).selectOption(card);
  await a.getByRole('button', { name: 'إنشاء دعوة', exact: true }).click();
  const invite = a.getByRole('textbox', { name: /رابط الدعوة للاستخدام مرة واحدة/ });
  await expect(invite).toHaveValue(/\/vodafone\?vfInvite=/);
  const r = await adminContext.newPage();
  r.on('pageerror', (e) => errors.push(e.message));
  await r.goto(await invite.inputValue());
  await r.locator('[name=displayName]').fill('عميل التسجيل');
  await r.locator('[name=username]').fill('vf-ui-register');
  await r.locator('[name=password]').fill('SyntheticRegister123!');
  await r.locator('[name=confirmPassword]').fill('SyntheticRegister123!');
  await r.getByRole('button', { name: 'إنشاء الحساب', exact: true }).click();
  await expect(r.locator('.vf-registration')).toHaveCount(0);
  await r.locator('[name=password]').fill('SyntheticRegister123!');
  await r.getByRole('button', { name: 'تسجيل الدخول', exact: true }).click();
  await expect(r.getByText('حسابك بانتظار اعتماد الإدارة', { exact: true })).toBeVisible();
  await a.reload();
  await a.getByRole('button', { name: 'حسابات العملاء', exact: true }).click({ timeout: 15_000 });
  await expect(a.getByRole('button', { name: 'اعتماد ربط الحساب', exact: true })).toHaveCount(1);
  await a.getByRole('button', { name: 'اعتماد ربط الحساب', exact: true }).click();
  await expect(r.locator('.vf-customer-balance')).toContainText('75');
  // Light/dark and phone/tablet/desktop fit; all amounts remain readable.
  await a.getByRole('button', { name: 'حوالات فودافون', exact: true }).click();
  await c.getByRole('button', { name: 'حوالة جديدة', exact: true }).click();
  for (const theme of ['light', 'dark'])
    for (const width of [360, 390, 768, 1440]) {
      for (const page of [a, c]) {
        await page.setViewportSize({ width, height: 960 });
        await page.evaluate((t) => {
          document.documentElement.dataset.theme = t;
        }, theme);
        await expect(page.locator('.vf')).toBeVisible();
        const overflow = await page.locator('.vf').evaluate((el) => el.scrollWidth > el.clientWidth + 2);
        assert.equal(overflow, false, `${theme}/${width}`);
      }
      if (width === 390 || width === 1440) {
        await a.screenshot({ path: resolve(shots, `admin-${theme}-${width}.png`), animations: 'disabled' });
        await c.screenshot({ path: resolve(shots, `client-${theme}-${width}.png`), animations: 'disabled' });
      }
    }
  assert.equal(db.prepare('SELECT current_balance_units n FROM customers WHERE id=?').get(cards[0])!.n, 20);
  assert.deepEqual(errors, []);
  console.log(
    'Vodafone UI passed: lost reply + reload replay, live admin/customer sync, generated receipt without upload, cash approval, registration, account activation, 16 layout/theme checks.',
  );
} finally {
  await browser.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
