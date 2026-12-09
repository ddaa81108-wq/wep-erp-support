import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { vodafoneCollectionFixture } from './helpers/vodafoneCollectionFixture.ts';
import { accountStatement } from '../src/server/vodafone/statement.ts';
import { customerLedger } from '../src/server/domain/customerQueries.ts';
import {
  addCustomerTransaction,
  correctCustomerTransaction,
  cancelCustomerTransaction,
} from '../src/server/domain/customerTransactions.ts';
import { decideCollection, markCollectionCashReceived } from '../src/server/domain/collections.ts';
import { reconcileFinancials } from '../src/server/domain/financialReconciliation.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';

test('VF statement is the original ledger: collector approval, cash custody, shortage, edit and cancellation', async () => {
  const f = await vodafoneCollectionFixture();
  try {
    const url = new URL('http://local/api/vodafone/statement');
    function match() {
      const customer = accountStatement(f.db, f.clients[1], url);
      const adminUrl = new URL(url);
      adminUrl.searchParams.set('customerId', f.cards[1]);
      assert.deepEqual(accountStatement(f.db, f.admin, adminUrl), customer);
      const source = customerLedger(
        f.db,
        f.cards[1],
        new URL('http://local?limit=50'),
        f.admin.organizationId,
      );
      assert.equal(customer.balanceUnits, f.balance());
      assert.deepEqual(
        customer.items.map((row) => row.id),
        source.items.map((row) => row.id).reverse(),
      );
      assert.equal(reconcileFinancials(f.db).status, 'matched');
      return customer;
    }
    match();
    decideCollection(f.db, f.admin, f.receipt.id, { decision: 'approve' }, 'test');
    assert.equal(match().balanceUnits, 70);
    const beforeCash = match();
    markCollectionCashReceived(f.db, f.admin, f.receipt.id, 'test');
    assert.deepEqual(match(), beforeCash, 'Cash custody must not post a second payment');
    const version = () =>
      Number(f.db.prepare('SELECT version FROM customers WHERE id=?').get(f.cards[1])!.version);
    const addition = addCustomerTransaction(
      f.db,
      f.admin,
      f.cards[1],
      {
        requestId: 'statement-shortage',
        expectedVersion: version(),
        type: 'debt',
        inputValue: 20,
        calculationMode: 'direct',
        date: new Date().toISOString(),
        note: 'عجز تسليم متحقق منه',
      },
      'test',
    );
    assert.equal(match().balanceUnits, 90);
    const id = String((addition.body.transaction as { id: string }).id);
    correctCustomerTransaction(
      f.db,
      f.admin,
      f.cards[1],
      id,
      {
        requestId: 'statement-correct',
        expectedVersion: version(),
        type: 'debt',
        inputValue: 10,
        calculationMode: 'direct',
        date: new Date().toISOString(),
        note: 'تصحيح العجز إلى عشرة',
      },
      'test',
    );
    assert.equal(match().balanceUnits, 80);
    cancelCustomerTransaction(
      f.db,
      f.admin,
      f.cards[1],
      id,
      {
        requestId: 'statement-cancel',
        expectedVersion: version(),
        reason: 'إلغاء العجز بعد المراجعة',
      },
      'test',
    );
    assert.equal(match().balanceUnits, 70);
    assert.equal(match().items.find((row) => row.id === id)!.status, 'reversed');
  } finally {
    f.db.close();
  }
});

test('VF statement scopes every page to the bound customer; pagination retains exact opening balances', async () => {
  const f = await vodafoneCollectionFixture();
  try {
    for (let i = 0; i < 65; i++) {
      addCustomerTransaction(
        f.db,
        f.admin,
        f.cards[1],
        {
          requestId: 'statement-page-' + i,
          expectedVersion: Number(
            f.db.prepare('SELECT version FROM customers WHERE id=?').get(f.cards[1])!.version,
          ),
          type: i % 2 ? 'payment' : 'debt',
          paymentMode: 'partial',
          inputValue: 1000000,
          calculationMode: 'direct',
          date: new Date().toISOString(),
          note: 'اختبار تقسيم الصفحات',
        },
        'test',
      );
    }
    const url = new URL('http://local/api/vodafone/statement');
    const latest = accountStatement(f.db, f.clients[1], url);
    assert.equal(latest.items.length, 50);
    assert.equal(latest.items[0].balanceUnits, latest.balanceUnits);
    url.searchParams.set('before', latest.nextCursor!);
    const older = accountStatement(f.db, f.clients[1], url);
    assert.equal(new Set([...latest.items, ...older.items].map((row) => row.id)).size, 66);
    assert.ok(older.items.every((row) => row.customerId === f.cards[1]));
    url.searchParams.set('customerId', f.cards[0]);
    assert.throws(() => accountStatement(f.db, f.clients[1], url));
    assert.throws(() => accountStatement(f.db, f.collector, new URL('http://local')));
    assert.throws(() => accountStatement(f.db, { ...f.admin, organizationId: 'foreign' }, url));
  } finally {
    f.db.close();
  }
});

test('VF HTTP rejects new deposit claims, safely replays a legacy claim and protects statements', async () => {
  const f = await vodafoneCollectionFixture();
  const legacy = f.payment('statement-legacy');
  const server = createApp(
    f.db,
    loadConfig({ databasePath: ':memory:', internetRequired: false, secureCookie: false, publicOrigin: '' }),
  );
  await listen(server, '127.0.0.1', 0);
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const session = createSession(f.db, f.clients[1].id, '1', 12);
  const headers = {
    Cookie: 'abdo_vodafone_session=' + session.token, 'x-abdo-portal': 'vodafone',
    'X-CSRF-Token': session.csrfToken,
    'X-Client-Api-Version': '1',
    'Content-Type': 'application/json',
  };
  try {
    const call = (requestId: string) =>
      fetch(base + '/api/vodafone/requests', {
        method: 'POST',
        headers,
        body: JSON.stringify({ requestId, kind: 'payment', amountLyd: 30 }),
      });
    assert.equal((await call('statement-new-deposit')).status, 400);
    const replay = await call('statement-legacy');
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).data.id, legacy.id);
    assert.equal((await fetch(base + '/api/vodafone/statement')).status, 401);
    assert.equal(
      (await fetch(base + '/api/vodafone/statement?customerId=' + f.cards[0], { headers })).status,
      404,
    );
    assert.equal((await fetch(base + '/api/vodafone/statement', { headers })).status, 200);
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM vf_requests').get()!.n, 1);
  } finally {
    server.closeRealtimeConnections();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    f.db.close();
  }
});
