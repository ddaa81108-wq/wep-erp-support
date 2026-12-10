import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { vodafoneCollectionFixture } from './helpers/vodafoneCollectionFixture.ts';
import { decideCollection } from '../src/server/domain/collections.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
const browser = await chromium.launch(),
  shots = resolve('artifacts/vodafone-deposit-link');
mkdirSync(shots, { recursive: true });
try {
  for (const approvedFirst of [false, true]) {
    const f = await vodafoneCollectionFixture();
    if (approvedFirst) decideCollection(f.db, f.admin, f.receipt.id, { decision: 'approve' }, 'test');
    const server = createApp(
      f.db,
      loadConfig({
        databasePath: ':memory:',
        internetRequired: false,
        publicOrigin: '',
        secureCookie: false,
      }),
    );
    await listen(server, '127.0.0.1', 0);
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const ac = await browser.newContext({ viewport: { width: 1450, height: 1000 } }),
      cc = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      for (const [ctx, u] of [
        [ac, f.admin],
        [cc, f.clients[1]],
      ] as const)
        await ctx.addCookies([
          { name: u.accountType === 'vodafone_customer' ? 'abdo_vodafone_session' : 'abdo_session', value: createSession(f.db, u.id, '1', 12).token, url: base },
        ]);
      const a = await ac.newPage(),
        c = await cc.newPage(),
        errors: string[] = [];
      for (const p of [a, c]) p.on('pageerror', (e) => errors.push(e.message));
      await c.goto(base + '/vodafone');
      await a.goto(base + '/erp');
      await a.getByRole('button', { name: 'استلامات تحويلات فودافون كاش', exact: true }).click();
      await c.locator('[name=amountEgp]').fill('1045');
      const egp = await c.locator('[name=amountEgp]').boundingBox(),
        rate = await c.locator('.vf-client-rate').boundingBox();
      assert.ok(
        egp && rate && rate.y >= egp.y + egp.height,
        'Rate is a separate row after the Egyptian amount',
      );
      await c.screenshot({ path: resolve(shots, 'customer-rate.png') });
      f.payment('legacy-collection-ui');
      await c.getByRole('button', { name: 'كشف الحساب', exact: true }).click();
      await a.reload();
      await a.getByRole('button', { name: 'استلامات تحويلات فودافون كاش', exact: true }).click({ timeout: 15_000 });
      await a.getByRole('button', { name: 'طلبات الإيداع السابقة', exact: true }).click();
      const row = a.locator('.vf-request');
      await expect(row).toHaveCount(1);
      await row.getByRole('button', { name: 'مراجعة الطلب', exact: true }).click();
      const dialog = a.getByRole('dialog', { name: 'مراجعة طلب فودافون', exact: true });
      await expect(dialog.getByRole('combobox', { name: 'طريقة الاستلام', exact: true })).toHaveValue(
        'collection',
      );
      const approve = dialog.getByRole('button', { name: 'اعتماد السداد', exact: true });
      await expect(approve).toBeDisabled();
      await dialog
        .getByRole('combobox', { name: 'استلام الموظف', exact: true })
        .selectOption('linked:' + f.receipt.id);
      await dialog.locator('input[type=checkbox]').check();
      if (!approvedFirst) {
        await a.screenshot({ path: resolve(shots, 'admin-review-light.png') });
        await a.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
        await a.screenshot({ path: resolve(shots, 'admin-review-dark.png') });
      }
      const requestId = String(f.db.prepare('SELECT id FROM vf_requests').get()!.id);
      assert.equal(
        (await cc.request.get(base + '/api/vodafone/admin/requests/' + requestId + '/collections', { headers: { 'x-abdo-portal': 'vodafone' } })).status(),
        403,
      );
      let lost = true;
      await a.route('**/api/vodafone/admin/requests/' + requestId, async (route) => {
        const response = await route.fetch();
        if (lost) {
          lost = false;
          await route.abort('failed');
        } else await route.fulfill({ response });
      });
      await approve.evaluate((el: HTMLButtonElement) => {
        for (let i = 0; i < 20; i++) el.click();
      });
      await expect(dialog.getByRole('button', { name: 'التحقق من الحفظ', exact: true })).toBeEnabled();
      assert.equal(f.balance(), 70);
      assert.equal(f.count(), 1);
      await dialog.getByRole('button', { name: 'التحقق من الحفظ', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(c.locator('.vf-customer-balance')).toContainText('70');
      assert.equal(f.count(), 1);
      assert.equal(
        f.db.prepare('SELECT cash_received_at FROM collection_submissions WHERE id=?').get(f.receipt.id)!
          .cash_received_at,
        null,
      );
      if (!approvedFirst) {
        await a.getByRole('button', { name: 'حسابات العملاء', exact: true }).click();
        await expect(a.locator('.vf-account-list article')).toHaveCount(2);
        const search = a.getByRole('textbox', { name: 'البحث في حسابات العملاء', exact: true });
        await search.fill('vf-test-1');
        await expect(a.locator('.vf-account-list article')).toHaveCount(1);
        await search.fill('');
        for (const width of [1450, 390]) {
          await a.setViewportSize({ width, height: 1000 });
          for (const theme of ['light', 'dark']) {
            await a.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
            assert.ok(
              await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
              'No accounts page overflow',
            );
            await a.screenshot({ path: resolve(shots, `accounts-${width}-${theme}.png`), fullPage: true });
          }
        }
      }
      assert.deepEqual(errors, []);
    } finally {
      await ac.close();
      await cc.close();
      await new Promise<void>((r) => server.close(() => r()));
      f.db.close();
    }
  }
  console.log(
    'PASS: pending and approved collector receipt; customer/admin live balances; 20 clicks + lost response retry = one payment; no cash custody change; customer denied admin matches; independent rate row; accounts search and light/dark phone/desktop without overflow.',
  );
} finally {
  await browser.close();
}
