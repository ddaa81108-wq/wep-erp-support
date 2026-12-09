import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { vodafoneCollectionFixture } from './helpers/vodafoneCollectionFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { reconcileFinancials } from '../src/server/domain/financialReconciliation.ts';

// An isolated database, including an actual committed transfer whose reply stalls.
const f = await vodafoneCollectionFixture();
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
const browser = await chromium.launch();
const adminSession = createSession(f.db, f.admin.id, '1', 12);
let releaseReply = () => {};
try {
  for (const stallReply of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      await context.addCookies([
        {
          name: 'abdo_vodafone_session',
          value: createSession(f.db, f.clients[1].id, '1', 12).token,
          url: base,
        },
      ]);
      const page = await context.newPage();
      const errors: string[] = [],
        keys: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      let first = true;
      const heldReply = new Promise<void>((resolve) => {
        releaseReply = resolve;
      });
      await page.route('**/api/vodafone/requests', async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        keys.push((route.request().postDataJSON() as { requestId: string }).requestId);
        const response = await route.fetch();
        if (stallReply && first) {
          first = false;
          const saved = (await response.json()).data as { id: string; version: number };
          // Administration accepts it while the original browser reply is stalled.
          const decision = await fetch(base + '/api/vodafone/admin/requests/' + saved.id, {
            method: 'POST',
            headers: {
              Cookie: 'abdo_session=' + adminSession.token,
              'X-CSRF-Token': adminSession.csrfToken,
              'X-Client-Api-Version': '1',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              requestId: 'recover-payment-approval',
              action: 'complete',
              expectedVersion: saved.version,
              confirmExecution: true,
              senderPhone: '1234',
            }),
          });
          assert.equal(decision.status, 200);
          await decision.json();
          await heldReply;
          try {
            await route.fulfill({ response });
          } catch {
            /* Browser already aborted. */
          }
        } else await route.fulfill({ response });
      });
      await page.goto(base + '/vodafone');
      await page.locator('[name=phone]').fill(stallReply ? '01000000002' : '01000000001');
      await page.locator('[name=amountLyd]').fill('30');
      const send = page.getByRole('button', { name: 'إرسال الحوالة', exact: true });
      await send.click();
      if (stallReply) {
        const verify = page.getByRole('button', { name: 'التحقق من الحفظ', exact: true });
        await expect(verify).toBeEnabled({ timeout: 26_000 });
        await expect(page.getByRole('button', { name: 'جارٍ الإرسال…', exact: true })).toHaveCount(0);
        await expect(page.getByRole('alert')).toContainText('دون تكراره');
        await expect(page.getByRole('button', { name: 'السجل', exact: true })).toBeDisabled();
        assert.equal(f.balance(), 130);
        assert.equal(f.count(), 0);
        await verify.click();
        await expect(verify).toHaveCount(0);
        assert.equal(keys.length, 2);
        assert.equal(keys[0], keys[1], 'Recovery must reuse the committed request identity');
        await expect(page.locator('.vf-customer-balance')).toContainText('130');
        releaseReply();
      }
      await expect(page.locator('[name=amountLyd]')).toHaveValue('');
      await expect(page.getByRole('button', { name: 'السجل', exact: true })).toBeEnabled();
      assert.equal(keys.length, stallReply ? 2 : 1);
      assert.deepEqual(errors, []);
      assert.equal(reconcileFinancials(f.db).status, 'matched');
    } finally {
      releaseReply();
      await context.close();
    }
  }
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM vf_requests').get()!.n, 2);
  assert.equal(f.count(), 0);
  console.log(
    'PASS: normal transfer unlocks; stalled reply after acceptance times out; same-key recovery; one ledger debt; balances matched.',
  );
} finally {
  releaseReply();
  await browser.close();
  server.closeRealtimeConnections();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  f.db.close();
}
