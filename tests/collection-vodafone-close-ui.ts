import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { vodafoneCollectionFixture } from './helpers/vodafoneCollectionFixture.ts';
import { decideRequest } from '../src/server/vodafone/commands.ts';
import { markCollectionCashReceived } from '../src/server/domain/collections.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { reconcileFinancials } from '../src/server/domain/financialReconciliation.ts';

const f = await vodafoneCollectionFixture();
const request = f.payment('close-ui-legacy-deposit');
decideRequest(
  f.db,
  f.admin,
  request.id,
  {
    requestId: 'close-ui-link',
    action: 'approve',
    expectedVersion: 1,
    confirmCash: true,
    paymentSource: 'collection',
    collectionId: f.receipt.id,
    collectionKind: 'linked',
  },
  'test',
);
markCollectionCashReceived(f.db, f.admin, f.receipt.id, 'test');
const server = createApp(
  f.db,
  loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
);
await listen(server, '127.0.0.1', 0);
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
const browser = await chromium.launch();
try {
  const contexts = await Promise.all(
    [f.admin, f.collector, f.clients[1]].map(async (user) => {
      const context = await browser.newContext();
      await context.addCookies([
        { name: user.accountType === 'vodafone_customer' ? 'abdo_vodafone_session' : 'abdo_session', value: createSession(f.db, user.id, '1', 12).token, url: base },
      ]);
      return context;
    }),
  );
  const pages = await Promise.all(contexts.map((context) => context.newPage()));
  const [a, e, c] = pages,
    errors: string[] = [];
  for (const p of pages) p.on('pageerror', (error) => errors.push(error.message));
  await a.goto(base + '/erp');
  await e.goto(base + '/erp');
  await c.goto(base + '/vodafone');
  for (const p of [a, e]) await p.getByRole('button', { name: 'قسم استلامات الديون', exact: true }).click();
  await c.getByRole('button', { name: 'كشف الحساب', exact: true }).click();
  await expect(a.locator('.admin-customer-collection-card')).toHaveCount(1);
  await expect(e.getByRole('button', { name: 'إغلاق ومسح الدفعة', exact: true })).toHaveCount(0);
  await a.getByRole('button', { name: 'إغلاق ومسح الدفعة', exact: true }).click();
  const dialog = a.getByRole('dialog');
  await dialog.getByRole('button', { name: 'نعم، امسح الدفعة', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(a.locator('.admin-customer-collection-card')).toHaveCount(0);
  await expect(c.locator('.vf-statement-balance')).toContainText('70');
  const worker = await contexts[1].request.get(base + '/api/collections/mine');
  assert.equal(worker.status(), 200);
  const mine = (await worker.json()).data;
  assert.equal(mine.items.length, 0);
  assert.equal(mine.summary.receiptCount, 0);
  assert.equal(f.balance(), 70);
  assert.equal(f.count(), 1);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM vf_deposit_collection_links').get()!.n, 1);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(reconcileFinancials(f.db).status, 'matched');
  assert.deepEqual(errors, []);
  console.log(
    'PASS: actual admin close button succeeds; worker has no work cards; client statement and original linked receipt stay intact; no financial reposting.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  f.db.close();
}
