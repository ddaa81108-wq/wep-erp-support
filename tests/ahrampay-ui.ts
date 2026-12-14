// Synthetic provider transport only. No traffic is sent to any payment service.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { profile } from '../src/server/vodafone/reads.ts';
const actualFetch = globalThis.fetch;
let posts = 0,
  allowCompletion = false;
globalThis.fetch = async (input, init) => {
  if (!String(input).startsWith('https://ahrampay.com/api/v1/merchant/')) {
    if (!String(input).startsWith('http://127.0.0.1:')) throw new Error('External traffic forbidden in test');
    return actualFetch(input, init);
  }
  if (init?.method === 'POST') posts++;
  return new Response(
    JSON.stringify({
      status: 'success',
      data: {
        invoice_number: 'ATT-local-1',
        status: allowCompletion ? 'completed' : 'pending',
        amount_egp: 1045,
        executed_numbers: allowCompletion
          ? [
              { phone_number: '01011111111', amount_egp: 600 },
              { phone_number: '01122222222', amount_egp: 445 },
            ]
          : [],
      },
    }),
  );
};
const { db, admin, clients } = await vodafoneFixture();
db.prepare('UPDATE users SET is_owner=1 WHERE id=?').run(admin.id);
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
);
await listen(server, '127.0.0.1', 0);
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
const browser = await chromium.launch();
const shots = resolve('artifacts/ahrampay-ui');
mkdirSync(shots, { recursive: true });
const errors: string[] = [];
try {
  const ac = await browser.newContext({ viewport: { width: 1450, height: 1000 } }),
    cc = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  for (const [ctx, user] of [
    [ac, admin],
    [cc, clients[0]],
  ] as const)
    await ctx.addCookies([
      {
        name: user.accountType === 'vodafone_customer' ? 'abdo_vodafone_session' : 'abdo_session',
        value: createSession(db, user.id, '1', 12).token,
        url: base,
      },
    ]);
  const a = await ac.newPage(),
    c = await cc.newPage();
  for (const page of [a, c]) page.on('pageerror', (e) => errors.push(e.message));
  await c.goto(base + '/vodafone');
  await a.goto(base + '/erp');
  console.log('Opening admin section');
  await a.screenshot({ path: join(shots, 'admin-before.png') });
  await a
    .getByRole('button', { name: 'استلامات تحويلات فودافون كاش', exact: true })
    .click({ timeout: 60000 });
  console.log('Admin section opened');
  await a.getByRole('button', { name: 'ربط الأهرام', exact: true }).click();
  await a.getByLabel('مفتاح API', { exact: true }).fill('synthetic-ui-secret');
  await a.getByRole('button', { name: 'حفظ مفتاح الربط', exact: true }).click();
  await expect(a.getByRole('status')).toContainText('تم حفظ المفتاح مشفرًا');
  assert.equal(posts, 0);
  await expect(a.getByLabel('مفتاح API', { exact: true })).toHaveValue('');
  await a.screenshot({ path: join(shots, 'settings-saved.png') });
  await a.getByRole('button', { name: 'حوالات فودافون', exact: true }).click();
  await c.locator('[name=phone]').fill('01012345678');
  await c.locator('[name=amountEgp]').fill('1045');
  await c.getByRole('button', { name: 'إرسال الحوالة', exact: true }).click();
  const row = a.locator('.vf-request');
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'توجيه للأهرام', exact: true }).click();
  const dialog = a.getByRole('dialog', { name: 'توجيه للأهرام', exact: true });
  await expect(dialog).toContainText('01012345678');
  for (const theme of ['light', 'dark']) {
    await a.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await a.screenshot({ path: join(shots, 'dispatch-' + theme + '.png') });
  }
  await dialog.getByRole('button', { name: 'رجوع', exact: true }).click();
  assert.equal(posts, 0);
  await row.getByRole('button', { name: 'توجيه للأهرام', exact: true }).click();
  await dialog.getByRole('button', { name: 'تأكيد التوجيه', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => posts).toBe(1);
  await expect(row).toContainText('جارٍ التنفيذ لدى الأهرام');
  await expect(row.getByRole('button', { name: 'إلغاء', exact: true })).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'إتمام العملية', exact: true })).toHaveCount(0);
  assert.equal(profile(db, clients[0]).balanceUnits, -100);
  await a.screenshot({ path: join(shots, 'provider-waiting.png') });
  allowCompletion = true;
  db.prepare('UPDATE vf_provider_jobs SET next_at=0').run();
  await expect.poll(() => profile(db, clients[0]).balanceUnits, { timeout: 15000 }).toBe(100);
  await expect(row).toContainText('تمت العملية');
  await expect(c.locator('.vf-customer-balance')).toHaveAttribute('data-balance', '1', { timeout: 15000 });
  await c.getByRole('button', { name: 'اطّلع على الوصل', exact: true }).click();
  await expect(c.getByRole('dialog', { name: 'وصل العملية' }).getByRole('img')).toBeVisible({
    timeout: 30000,
  });
  const reopened = await cc.newPage();
  await reopened.goto(base + '/vodafone');
  await expect(reopened.locator('.vf-customer-balance')).toBeVisible();
  await expect(reopened.getByRole('button', { name: 'اطّلع على الوصل', exact: true })).toHaveCount(0);
  await reopened.close();
  await row.getByRole('button', { name: 'الوصل / مشاركة', exact: true }).click();
  await expect(a.getByRole('dialog', { name: 'وصل العملية' }).getByRole('img')).toBeVisible({
    timeout: 30000,
  });
  await a.screenshot({ path: join(shots, 'provider-split-receipt.png') });
  await c.screenshot({ path: join(shots, 'customer-completed.png') });
  for (const [page, role] of [
    [a, 'admin'],
    [c, 'customer'],
  ] as const) {
    const receipt = page.getByRole('dialog', { name: 'وصل العملية' });
    const image = receipt.getByRole('img');
    const first = await image.getAttribute('src');
    await expect(receipt.getByRole('heading')).toHaveText('وصل الدفعة 1 من 2');
    for (const [part, amount] of [
      [1, 600],
      [2, 445],
    ] as const) {
      await receipt.getByRole('button', { name: `الدفعة ${part} · ${amount}`, exact: true }).click();
      await expect(image).toBeVisible({ timeout: 30000 });
      if (part === 2) assert.notEqual(await image.getAttribute('src'), first);
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        receipt.getByRole('button', { name: 'حفظ الصورة' }).click(),
      ]);
      assert.ok(download.suggestedFilename().endsWith(`-part-${part}.png`));
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
        Object.defineProperty(navigator, 'share', {
          configurable: true,
          value: async ({ files }: ShareData) => {
            document.documentElement.dataset.sharedReceipt = files?.[0]?.name;
          },
        });
      });
      await receipt.getByRole('button', { name: 'مشاركة', exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('data-shared-receipt', download.suggestedFilename());
      await page.screenshot({ path: join(shots, `${role}-receipt-part-${part}.png`) });
    }
  }
  await expect(row).toHaveCount(1);
  assert.equal(profile(db, clients[0]).balanceUnits, 100);
  assert.equal(posts, 1);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: actual admin/customer UI, dispatch confirmation/cancel, durable queue, hidden manual actions, live balance, split receipt; one synthetic provider POST.',
  );
} catch (error) {
  for (const context of browser.contexts())
    for (const page of context.pages()) {
      console.log((await page.locator('body').innerText()).slice(0, 3000));
      await page.screenshot({
        path: join(shots, 'failure-' + (page.url().includes('/erp') ? 'admin' : 'client') + '.png'),
      });
    }
  throw error;
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
  globalThis.fetch = actualFetch;
  delete process.env.AHRAMPAY_ENABLED;
  delete process.env.AHRAMPAY_BASE_URL;
  delete process.env.AHRAMPAY_KEY_FILE;
}
