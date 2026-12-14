import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { createCustomer } from '../src/server/domain/customers.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
const { db, admin } = await vodafoneFixture();
createCustomer(
  db,
  admin,
  { name: 'عميل حساب جديد', openingBalance: 75, requestId: 'vf-new-email-ui' },
  'test',
);
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
);
await listen(server, '127.0.0.1', 0);
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
  browser = await chromium.launch(),
  shots = resolve('artifacts/vodafone-account');
mkdirSync(shots, { recursive: true });
try {
  const manager = await browser.newContext({ viewport: { width: 1500, height: 1000 } }),
    client = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await manager.addCookies([
    { name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base },
  ]);
  const a = await manager.newPage(),
    p = await client.newPage(),
    errors: string[] = [];
  for (const page of [a, p]) page.on('pageerror', (e) => errors.push(e.message));
  await a.goto(base + '/erp');
  await a.getByRole('button', { name: 'استلامات تحويلات فودافون كاش', exact: true }).click();
  await a.getByRole('button', { name: 'حسابات العملاء', exact: true }).click();
  await a.getByLabel('البحث عن كارت العميل', { exact: true }).fill('عميل حساب جديد');
  await a.getByRole('button', { name: 'بحث الكروت', exact: true }).click();
  await expect(a.getByLabel('الكارت المرتبط', { exact: true }).locator('option')).toHaveCount(2);
  await a.getByLabel('الكارت المرتبط', { exact: true }).selectOption({ label: 'عميل حساب جديد' });
  await a.locator('[name=username]').fill('1111');
  for (const theme of ['light', 'dark']) {
    await a.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await a.locator('[name=username]').focus();
    const style = await a.locator('[name=username]').evaluate((el) => ({
      outline: getComputedStyle(el).outlineStyle,
      shadow: getComputedStyle(el).boxShadow,
    }));
    assert.equal(style.outline, 'none');
    assert.equal(style.shadow, 'none');
  }
  await a.locator('[name=temporaryPassword]').fill('SyntheticTemp123!');
  await a.getByRole('button', { name: 'إنشاء حساب العميل', exact: true }).click();
  await expect(a.locator('.vf-account-list')).toContainText('1111');
  await expect(a.locator('[name=temporaryPassword]')).toHaveValue('');
  const initialRow = a.locator('.vf-account-list article').filter({ hasText: '1111' });
  await initialRow.getByRole('button', { name: 'عرض كلمة المرور المؤقتة', exact: true }).click();
  await expect(initialRow.getByLabel('كلمة المرور المؤقتة', { exact: true })).toHaveText('SyntheticTemp123!');
  await initialRow.getByRole('button', { name: 'إخفاء الكلمة المؤقتة', exact: true }).click();
  await expect(initialRow.getByLabel('كلمة المرور المؤقتة', { exact: true })).toHaveCount(0);
  await a.screenshot({ path: resolve(shots, 'admin-create.png'), animations: 'disabled' });
  await p.goto(base + '/vodafone');
  await expect(p).toHaveTitle('فودافون كاش');
  await expect(p.getByText('حوالات فودافون كاش. معنا أنت في أمان، وراحتك هي مسؤوليتنا.', { exact: true })).toBeVisible();
  await expect(p.getByRole('heading', { name: 'دخول العملاء', exact: true })).toBeVisible();
  await expect(p.getByRole('button', { name: 'إنشاء حساب موظف', exact: true })).toHaveCount(0);
  for (const theme of ['light', 'dark']) {
    await p.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await p.locator('[name=username]').focus();
    const focusStyle = await p.locator('[name=username]').evaluate((el) => ({
      outline: getComputedStyle(el).outlineStyle,
      shadow: getComputedStyle(el).boxShadow,
      wrapper: getComputedStyle(el.parentElement!).outlineStyle,
    }));
    assert.equal(focusStyle.outline, 'none');
    assert.equal(focusStyle.shadow, 'none');
    assert.equal(focusStyle.wrapper, 'none');
    await p.screenshot({ path: resolve(shots, 'login-' + theme + '.png'), animations: 'disabled' });
  }
  await p.locator('[name=username]').fill('1111');
  await p.locator('[name=password]').fill('SyntheticTemp123!');
  await p.getByRole('button', { name: 'تسجيل الدخول', exact: true }).click();
  await expect(p.getByRole('heading', { name: 'غيّر كلمة المرور المؤقتة', exact: true })).toBeVisible();
  await p.screenshot({ path: resolve(shots, 'first-login-change.png'), animations: 'disabled' });
  assert.equal((await client.request.get(base + '/api/vodafone/me', { headers: { 'x-abdo-portal': 'vodafone' } })).status(), 403);
  await p.locator('[name=currentPassword]').fill('SyntheticTemp123!');
  await p.locator('[name=newPassword]').fill('PrivateCustomer456!');
  await p.locator('[name=confirm]').fill('PrivateCustomer456!');
  await p.getByRole('button', { name: 'حفظ ودخول المنظومة', exact: true }).click();
  await expect(p.locator('.vf-customer-balance')).toContainText('75');
  await expect(initialRow.getByRole('button', { name: 'عرض كلمة المرور المؤقتة', exact: true })).toHaveCount(
    0,
  );
  await expect(initialRow).toContainText('غيّر العميل كلمة المرور');
  assert.equal(
    db
      .prepare(
        'SELECT count(*) n FROM vf_initial_credentials c JOIN users u ON u.id=c.user_id WHERE u.username=?',
      )
      .get('1111')!.n,
    0,
  );
  assert.ok(!(await p.locator('.vf-customer-header').innerText()).includes('VIB'));
  await p.screenshot({ path: resolve(shots, 'customer-after-change.png'), animations: 'disabled' });
  await p.getByRole('button', { name: 'خروج', exact: true }).click();
  await expect(p.getByRole('heading', { name: 'دخول العملاء', exact: true })).toBeVisible();
  await p.locator('[name=username]').fill('1111');
  await p.locator('[name=password]').fill('PrivateCustomer456!');
  await p.getByRole('button', { name: 'تسجيل الدخول', exact: true }).click();
  await expect(p.locator('.vf-customer-balance')).toBeVisible();
  await expect(p.locator('[name=currentPassword]')).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log(
    'VF account UI passed: create from admin, fixed card, cleared temporary secret, unbranded customer login, forced first password change, protected API and subsequent login.',
  );
} finally {
  await browser.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
