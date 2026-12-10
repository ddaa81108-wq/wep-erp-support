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
const { db, admin, clients } = await vodafoneFixture();
const app = createApp(
  db,
  loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
);
await listen(app, '127.0.0.1', 0);
const base = 'http://127.0.0.1:' + (app.address() as AddressInfo).port,
  browser = await chromium.launch();
const shots = resolve('artifacts/vodafone-edit');
mkdirSync(shots, { recursive: true });
try {
  const cc = await browser.newContext({ viewport: { width: 390, height: 844 } }),
    ac = await browser.newContext({ viewport: { width: 1450, height: 960 } });
  for (const [c, u] of [
    [cc, clients[0]],
    [ac, admin],
  ] as const)
    await c.addCookies([{ name: u.accountType === 'vodafone_customer' ? 'abdo_vodafone_session' : 'abdo_session', value: createSession(db, u.id, '1', 12).token, url: base }]);
  const c = await cc.newPage(),
    a = await ac.newPage(),
    errors: string[] = [];
  for (const p of [c, a]) p.on('pageerror', (e) => errors.push(e.message));
  await c.goto(base + '/vodafone');
  await a.goto(base + '/erp');
  await a.getByRole('button', { name: 'استلامات تحويلات فودافون كاش', exact: true }).click();
  await c.locator('[name=phone]').fill('01011111111');
  await c.locator('[name=amountEgp]').fill('1045');
  await c.getByRole('button', { name: 'إرسال الحوالة', exact: true }).click();
  await c.getByRole('button', { name: 'متابعة العمليات ←', exact: true }).click();
  await expect(
    c.locator('.vf-latest').getByRole('button', { name: 'تعديل الحوالة', exact: true }),
  ).toBeVisible();
  await c.locator('.vf-latest').getByRole('button', { name: 'تعديل الحوالة', exact: true }).click();
  const edit = c.getByRole('dialog', { name: 'تعديل الحوالة قبل التنفيذ' });
  await edit.locator('[name=phone]').fill('01111111111');
  await edit.locator('[name=amountEgp]').fill('2090');
  await expect(edit.locator('[name=amountLyd]')).toHaveValue('400');
  for (const theme of ['light', 'dark']) {
    await c.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await c.screenshot({ path: resolve(shots, 'edit-' + theme + '.png'), animations: 'disabled' });
  }
  let lost = true;
  await c.route('**/api/vodafone/requests/*/edit', async (route) => {
    const response = await route.fetch();
    if (lost) {
      lost = false;
      await route.abort('failed');
    } else await route.fulfill({ response });
  });
  await edit.getByRole('button', { name: 'حفظ تعديل الحوالة', exact: true }).click();
  await expect(edit.getByRole('button', { name: 'التحقق من حفظ التعديل', exact: true })).toBeVisible();
  assert.equal(db.prepare('SELECT version FROM vf_requests').get()!.version, 2);
  assert.equal(profile(db, clients[0]).balanceUnits, -100);
  await c.reload();
  await expect(edit).toBeVisible();
  await edit.getByRole('button', { name: 'التحقق من حفظ التعديل', exact: true }).click();
  await expect(edit).toHaveCount(0);
  assert.equal(db.prepare('SELECT version FROM vf_requests').get()!.version, 2);
  assert.equal(db.prepare('SELECT count(*) n FROM vf_requests').get()!.n, 1);
  await expect(a.locator('.vf-request')).toContainText('01111111111');
  await expect(a.locator('.vf-request')).toContainText('2,090');
  await c.getByRole('button', { name: 'السجل', exact: true }).click();
  await c.locator('.vf-mobile-history-card:visible').getByRole('button', { name: 'تعديل', exact: true }).click();
  // Administrative execution races a customer who already opened the edit form.
  await edit.locator('[name=amountEgp]').fill('3135');
  const decision = a.getByRole('dialog', { name: 'مراجعة طلب فودافون' });
  await a.getByRole('button', { name: 'بدء التنفيذ', exact: true }).click();
  await expect(decision).toHaveCount(0);
  await edit.getByRole('button', { name: 'حفظ تعديل الحوالة', exact: true }).click();
  await expect(edit.getByRole('alert')).toContainText('تغير الطلب');
  assert.equal(db.prepare('SELECT egp_units FROM vf_requests').get()!.egp_units, 2090);
  await edit.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await expect(
    c.locator('.vf-mobile-history-card:visible').getByRole('button', { name: 'تعديل', exact: true }),
  ).toHaveCount(0);
  const editor = await prepareTransferCompletion(a, a.locator('.vf-request'), '1234');
  await editor.getByRole('button', { name: 'تأكيد نجاح الحوالة', exact: true }).click();
  await expect(c.locator('.vf-customer-balance')).toContainText('300');
  assert.equal(profile(db, clients[0]).balanceUnits, 300);
  const id = String(db.prepare('SELECT id FROM vf_requests').get()!.id),
    other = await browser.newContext();
  await other.addCookies([
    { name: 'abdo_vodafone_session', value: createSession(db, clients[1].id, '1', 12).token, url: base },
  ]);
  assert.equal((await other.request.get(base + '/api/vodafone/requests/' + id, { headers: { 'x-abdo-portal': 'vodafone' } })).status(), 404);
  assert.equal(
    (await cc.request.post(base + '/api/vodafone/requests/' + id + '/edit', { data: {}, headers: { 'x-abdo-portal': 'vodafone' } })).status(),
    403,
  );
  // A LYD-origin quote loses a unit if blindly divided back. Note-only saves must preserve it.
  await c.getByRole('button', { name: 'حوالة جديدة', exact: true }).click();
  await c.locator('[name=phone]').fill('01211111111');
  await c.locator('[name=amountLyd]').fill('150');
  await expect(c.locator('[name=amountEgp]')).toHaveValue('783');
  await c.getByRole('button', { name: 'إرسال الحوالة', exact: true }).click();
  await c.getByRole('button', { name: 'متابعة العمليات ←', exact: true }).click();
  await c.locator('.vf-latest').getByRole('button', { name: 'تعديل الحوالة', exact: true }).click();
  await expect(edit.locator('[name=amountEgp]')).toHaveValue('783');
  await expect(edit.locator('[name=amountLyd]')).toHaveValue('150');
  await edit
    .getByRole('textbox', { name: 'ملاحظة اختيارية', exact: true })
    .fill('تغيير الملاحظة دون تغيير المبلغ');
  await edit.getByRole('button', { name: 'حفظ تعديل الحوالة', exact: true }).click();
  await expect(edit).toHaveCount(0);
  const rounded = db.prepare("SELECT lyd_units,egp_units FROM vf_requests WHERE phone='01211111111'").get()!;
  assert.equal(rounded.lyd_units, 150);
  assert.equal(rounded.egp_units, 783);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: own pending edit from follow-up/history; light/dark phone; exact recalculation; lost edit reply+reload replay once; live admin sync; execution/edit conflict rejected; final debit uses edited amount once; private detail and CSRF.',
  );
} finally {
  await browser.close();
  await new Promise<void>((r) => app.close(() => r()));
  db.close();
}
