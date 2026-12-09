import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { vodafoneCollectionFixture } from './helpers/vodafoneCollectionFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { reconcileFinancials } from '../src/server/domain/financialReconciliation.ts';

const f = await vodafoneCollectionFixture();
const server = createApp(
  f.db,
  loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
);
await listen(server, '127.0.0.1', 0);
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
const browser = await chromium.launch();
const shots = resolve('artifacts/vodafone-statement');
mkdirSync(shots, { recursive: true });
try {
  const ac = await browser.newContext({ viewport: { width: 1440, height: 960 } }),
    cc = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const adminSession = createSession(f.db, f.admin.id, '1', 12);
  await ac.addCookies([{ name: 'abdo_session', value: adminSession.token, url: base }]);
  await cc.addCookies([
    { name: 'abdo_vodafone_session', value: createSession(f.db, f.clients[1].id, '1', 12).token, url: base },
  ]);
  const a = await ac.newPage(),
    c = await cc.newPage(),
    errors: string[] = [];
  for (const p of [a, c]) p.on('pageerror', (e) => errors.push(e.message));
  async function post(path: string, body: Record<string, unknown> = {}) {
    const csrf = (await (await ac.request.get(base + '/api/auth/csrf')).json()).data.csrfToken as string;
    const response = await ac.request.post(base + path, {
      headers: { 'X-CSRF-Token': csrf, 'X-Client-Api-Version': '1' },
      data: body,
    });
    assert.ok(response.ok(), await response.text());
    return (await response.json()).data;
  }
  await c.goto(base + '/vodafone');
  await a.goto(base + '/erp');
  await a.getByRole('button', { name: 'استلامات تحويلات فودافون كاش', exact: true }).click();
  await a.getByRole('button', { name: 'كشف الحسابات', exact: true }).click();
  await c.getByRole('button', { name: 'كشف الحساب', exact: true }).click();
  await expect(c.locator('[name=amountLyd]')).toHaveCount(0);
  await expect(c.getByRole('button', { name: 'إرسال الإيداع للمراجعة' })).toHaveCount(0);
  await a.getByRole('combobox', { name: 'عميل كشف الحساب' }).selectOption(f.cards[1]);
  const ca = c.locator('.vf-account-statement'),
    aa = a.locator('.vf-account-statement');
  await expect(ca.locator('.vf-statement-balance')).toContainText('100');
  await post('/api/collections/submissions/' + f.receipt.id + '/decision', { decision: 'approve' });
  await expect(ca.locator('.vf-statement-balance')).toContainText('70');
  await expect(aa.locator('.vf-statement-balance')).toContainText('70');
  await expect(c.locator('.vf-customer-balance')).toContainText('70');
  assert.deepEqual(
    await ca.locator('tbody tr').allTextContents(),
    await aa
      .locator('tbody tr')
      .allTextContents()
      .then((rows) =>
        rows.map((row) =>
          row.replace(
            f.db.prepare('SELECT name FROM customers WHERE id=?').get(f.cards[1])!.name as string,
            '',
          ),
        ),
      ),
  );
  const before = f.count();
  await post('/api/collections/submissions/' + f.receipt.id + '/cash-received');
  assert.equal(f.count(), before);
  const version = () =>
    Number(f.db.prepare('SELECT version FROM customers WHERE id=?').get(f.cards[1])!.version);
  const tx = await post('/api/customers/' + f.cards[1] + '/transactions', {
    requestId: 'statement-ui-shortage',
    expectedVersion: version(),
    type: 'debt',
    inputValue: 20,
    calculationMode: 'direct',
    date: new Date().toISOString(),
    note: 'عجز تسليم متحقق منه',
  });
  await expect(ca).toContainText('عجز تسليم متحقق منه');
  await expect(ca.locator('.vf-statement-balance')).toContainText('90');
  await post('/api/customers/' + f.cards[1] + '/transactions/' + tx.transaction.id + '/corrections', {
    requestId: 'statement-ui-correct',
    expectedVersion: version(),
    type: 'debt',
    inputValue: 10,
    calculationMode: 'direct',
    date: new Date().toISOString(),
    note: 'تصحيح العجز إلى عشرة',
  });
  await expect(ca).toContainText('تصحيح العجز إلى عشرة');
  await expect(ca.locator('.vf-statement-balance')).toContainText('80');
  await post('/api/customers/' + f.cards[1] + '/transactions/' + tx.transaction.id + '/cancel', {
    requestId: 'statement-ui-cancel',
    expectedVersion: version(),
    reason: 'إلغاء بعد مراجعة النقدية',
  });
  await expect(ca.locator("tr[data-status='reversed']")).toContainText('ملغاة');
  await expect(ca.locator('.vf-statement-balance')).toContainText('70');
  await expect(aa.locator('.vf-statement-balance')).toContainText('70');
  await post('/api/customers/' + f.cards[1] + '/transactions', {
    requestId: 'statement-ui-million',
    expectedVersion: version(),
    type: 'debt',
    inputValue: 1000000,
    calculationMode: 'direct',
    date: new Date().toISOString(),
    note: 'اختبار وضوح مليون دينار',
  });
  await expect(ca).toContainText('1,000,000');
  for (const width of [360, 390, 768, 1440])
    for (const theme of ['light', 'dark'])
      for (const p of [a, c]) {
        await p.setViewportSize({ width, height: 900 });
        await p.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
        assert.ok(
          await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          'No document overflow',
        );
        const header = p.locator('.vf-statement-scroll th').first();
        assert.notEqual(
          await header.evaluate((el) => getComputedStyle(el).backgroundColor),
          'rgba(0, 0, 0, 0)',
        );
        assert.ok((await header.boundingBox())!.height < 65, 'Headers remain horizontal on a phone');
        assert.ok(
          await p
            .locator('.vf-statement-number')
            .evaluateAll((cells) => cells.every((cell) => cell.scrollWidth <= cell.clientWidth)),
          'Full amounts fit their cells',
        );
        if (width === 390 || width === 1440)
          await p.screenshot({
            path: resolve(shots, `${p === a ? 'admin' : 'customer'}-${width}-${theme}.png`),
            fullPage: true,
          });
      }
  assert.equal(reconcileFinancials(f.db).status, 'matched');
  // More than one page, with live invalidation and no duplicate rows on either view.
  for (let i = 0; i < 52; i++)
    await post('/api/customers/' + f.cards[1] + '/transactions', {
      requestId: 'statement-ui-page-' + i,
      expectedVersion: version(),
      type: 'debt',
      inputValue: 1,
      calculationMode: 'direct',
      date: new Date().toISOString(),
      note: 'اختبار تحميل السجل ' + i,
    });
  await expect(ca.locator('tbody tr')).toHaveCount(50);
  await expect(aa.locator('tbody tr')).toHaveCount(50);
  await ca.getByRole('button', { name: 'عرض الأقدم', exact: true }).click();
  await aa.getByRole('button', { name: 'عرض الأقدم', exact: true }).click();
  await expect(ca.locator('tbody tr')).toHaveCount(56);
  await expect(aa.locator('tbody tr')).toHaveCount(56);
  await aa.locator('tbody tr').first().getByRole('button').click();
  await expect(aa.locator('tbody tr')).toHaveCount(56);
  await a.getByRole('combobox', { name: 'عميل كشف الحساب' }).selectOption(f.cards[0]);
  await expect(aa).toContainText('أمانة للعميل');
  await expect(aa.locator('tbody tr')).toHaveCount(1);
  await a.getByRole('combobox', { name: 'عميل كشف الحساب' }).selectOption('');
  await expect(aa.locator('tbody tr')).toHaveCount(50);
  assert.equal(reconcileFinancials(f.db).status, 'matched');
  assert.deepEqual(errors, []);
  console.log(
    'PASS: client/admin live statement parity; collector approval; cash receipt posts nothing; shortage/edit/cancel live; no deposit entry; 16 viewport/theme checks.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  f.db.close();
}
