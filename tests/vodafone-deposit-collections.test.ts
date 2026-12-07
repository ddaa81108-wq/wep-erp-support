import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vodafoneCollectionFixture as fixture } from './helpers/vodafoneCollectionFixture.ts';
import { decideRequest } from '../src/server/vodafone/commands.ts';
import { depositCollections } from '../src/server/vodafone/depositCollections.ts';
import {
  decideCollection,
  markCollectionCashReceived,
  createUnlinkedCollectionReceipt,
  decideUnlinkedCollectionReceipt,
} from '../src/server/domain/collections.ts';
import { cancelCollectionApproval } from '../src/server/domain/collectionApprovalCancellation.ts';
import { cancelCustomerTransaction } from '../src/server/domain/customerTransactions.ts';
import { HttpError } from '../src/server/http/errors.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import type { AddressInfo } from 'node:net';
import { reconcileFinancials } from '../src/server/domain/financialReconciliation.ts';
const code = (expected: string) => (error: unknown) => error instanceof HttpError && error.code === expected;

test('two admin sessions racing to claim one employee receipt yield one successful deposit and one conflict', async () => {
  const f = await fixture(),
    server = createApp(f.db, loadConfig({ databasePath: ':memory:', internetRequired: false }));
  try {
    const requests = [f.payment('race-deposit-a'), f.payment('race-deposit-b')];
    await listen(server, '127.0.0.1', 0);
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const responses = await Promise.all(
      requests.map((p, i) => {
        const session = createSession(f.db, f.admin.id, '1', 12);
        return fetch(base + '/api/vodafone/admin/requests/' + p.id, {
          method: 'POST',
          headers: {
            Cookie: 'abdo_session=' + session.token,
            'X-CSRF-Token': session.csrfToken,
            'X-Client-Api-Version': '1',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            requestId: 'admin-race-' + i,
            action: 'approve',
            expectedVersion: 1,
            confirmCash: true,
            paymentSource: 'collection',
            collectionId: f.receipt.id,
            collectionKind: 'linked',
          }),
        });
      }),
    );
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
    assert.equal(f.count(), 1);
    assert.equal(f.balance(), 70);
    assert.equal(reconcileFinancials(f.db).status, 'matched');
  } finally {
    server.closeRealtimeConnections();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    f.db.close();
  }
});

test('rejected, unknown and foreign organization receipts cannot acknowledge a deposit', async () => {
  const f = await fixture();
  try {
    decideCollection(
      f.db,
      f.admin,
      f.receipt.id,
      { decision: 'reject', note: 'اختبار رفض الاستلام' },
      'test',
    );
    const p = f.payment('rejected-collection');
    assert.equal(depositCollections(f.db, f.admin, p.id).items.length, 0);
    for (const collectionId of [f.receipt.id, 'missing-receipt'])
      assert.throws(
        () =>
          decideRequest(
            f.db,
            f.admin,
            p.id,
            {
              requestId: 'reject-' + collectionId,
              action: 'approve',
              expectedVersion: 1,
              confirmCash: true,
              paymentSource: 'collection',
              collectionId,
              collectionKind: 'linked',
            },
            'test',
          ),
        code('VF_COLLECTION_CHANGED'),
      );
    assert.throws(() => depositCollections(f.db, { ...f.admin, organizationId: 'foreign-org' }, p.id));
    assert.equal(f.balance(), 100);
    assert.equal(f.count(), 0);
  } finally {
    f.db.close();
  }
});
test('unlinked receipt acknowledges deposit only after approval onto the same LYD card', async () => {
  const f = await fixture();
  try {
    const r = createUnlinkedCollectionReceipt(
      f.db,
      f.collector,
      { requestId: 'unlinked-deposit-receipt', customerName: 'نقدية ليبية تجريبية', amountUnits: 30 },
      'test',
    );
    const p = f.payment('approved-unlinked-deposit');
    assert.equal(
      depositCollections(f.db, f.admin, p.id).items.some((x) => x.id === r.id),
      false,
    );
    decideUnlinkedCollectionReceipt(
      f.db,
      f.admin,
      r.id,
      { decision: 'approve', customerId: f.cards[1], entryType: 'payment' },
      'test',
    );
    decideRequest(
      f.db,
      f.admin,
      p.id,
      {
        requestId: 'link-unlinked-receipt',
        action: 'approve',
        expectedVersion: 1,
        confirmCash: true,
        paymentSource: 'collection',
        collectionId: r.id,
        collectionKind: 'unlinked',
      },
      'test',
    );
    assert.equal(f.balance(), 70);
    assert.equal(f.count(), 1);
  } finally {
    f.db.close();
  }
});
test('deposit and pending employee receipt approve atomically, 20 retries post once and retain cash custody', async () => {
  const f = await fixture();
  try {
    const p = f.payment('pending-link'),
      input = {
        requestId: 'approve-pending-link',
        action: 'approve',
        expectedVersion: p.version,
        confirmCash: true,
        paymentSource: 'collection',
        collectionId: f.receipt.id,
        collectionKind: 'linked',
      };
    assert.equal(depositCollections(f.db, f.admin, p.id).items.length, 1);
    for (let i = 0; i < 20; i++) decideRequest(f.db, f.admin, p.id, input, 'retry');
    assert.equal(f.balance(), 70);
    assert.equal(f.count(), 1);
    const receipt = f.db.prepare('SELECT * FROM collection_submissions WHERE id=?').get(f.receipt.id)!;
    assert.equal(receipt.status, 'approved');
    assert.equal(receipt.cash_received_at, null);
    const request = f.db.prepare('SELECT * FROM vf_requests WHERE id=?').get(p.id)!;
    assert.equal(request.ledger_transaction_id, receipt.approved_transaction_id);
    assert.equal(depositCollections(f.db, f.admin, p.id).items.length, 0);
    const second = f.payment('same-receipt-again');
    assert.throws(
      () => decideRequest(f.db, f.admin, second.id, { ...input, requestId: 'other-deposit' }, 'test'),
      code('VF_COLLECTION_CHANGED'),
    );
    assert.equal(f.count(), 1);
    assert.throws(
      () =>
        cancelCollectionApproval(
          f.db,
          f.admin,
          f.receipt.id,
          {
            requestId: 'reverse-linked',
            reason: 'اختبار حماية الربط',
            expectedTransactionId: receipt.approved_transaction_id,
          },
          'test',
        ),
      code('VF_DEPOSIT_LINKED'),
    );
    const version = f.db.prepare('SELECT version FROM customers WHERE id=?').get(f.cards[1])!.version;
    assert.throws(
      () =>
        cancelCustomerTransaction(
          f.db,
          f.admin,
          f.cards[1],
          String(receipt.approved_transaction_id),
          { requestId: 'reverse-ledger-linked', expectedVersion: version },
          'test',
        ),
      code('VF_DEPOSIT_LINKED'),
    );
    markCollectionCashReceived(f.db, f.admin, f.receipt.id, 'test');
    assert.equal(f.balance(), 70);
    assert.equal(f.count(), 1);
  } finally {
    f.db.close();
  }
});
test('already approved employee receipt links without a second payment; wrong client, amount and rejected receipt fail', async () => {
  const f = await fixture();
  try {
    decideCollection(f.db, f.admin, f.receipt.id, { decision: 'approve' }, 'test');
    const wrong = f.payment('wrong-client', f.clients[0]),
      amount = f.payment('wrong-amount', f.clients[1], 31);
    const input = {
      action: 'approve',
      expectedVersion: 1,
      confirmCash: true,
      paymentSource: 'collection',
      collectionId: f.receipt.id,
      collectionKind: 'linked',
    };
    assert.throws(
      () => decideRequest(f.db, f.admin, wrong.id, { ...input, requestId: 'wrong-client-link' }, 'test'),
      code('VF_COLLECTION_CHANGED'),
    );
    assert.throws(
      () => decideRequest(f.db, f.admin, amount.id, { ...input, requestId: 'wrong-amount-link' }, 'test'),
      code('VF_COLLECTION_CHANGED'),
    );
    const p = f.payment('approved-link');
    assert.throws(() =>
      decideRequest(f.db, f.clients[1], p.id, { ...input, requestId: 'client-forbidden' }, 'test'),
    );
    decideRequest(f.db, f.admin, p.id, { ...input, requestId: 'existing-approved-link' }, 'test');
    assert.equal(f.balance(), 70);
    assert.equal(f.count(), 1);
    assert.throws(
      () =>
        decideRequest(
          f.db,
          f.admin,
          p.id,
          { ...input, expectedVersion: 2, requestId: 'second-admin' },
          'test',
        ),
      code('VF_FINAL'),
    );
  } finally {
    f.db.close();
  }
});
test('failed deposit link rolls back employee approval and posting; explicit independent cash stays separate', async () => {
  const f = await fixture();
  try {
    const p = f.payment('rollback-link'),
      input = {
        action: 'approve',
        expectedVersion: 1,
        confirmCash: true,
        paymentSource: 'collection',
        collectionId: f.receipt.id,
        collectionKind: 'linked',
        requestId: 'rollback-decision',
      };
    f.db.exec(
      "CREATE TRIGGER fail_vf_deposit BEFORE INSERT ON vf_deposit_collection_links BEGIN SELECT RAISE(ABORT,'simulated_failure'); END;",
    );
    assert.throws(() => decideRequest(f.db, f.admin, p.id, input, 'test'));
    assert.equal(f.balance(), 100);
    assert.equal(f.count(), 0);
    assert.equal(
      f.db.prepare('SELECT status FROM collection_submissions WHERE id=?').get(f.receipt.id)!.status,
      'pending',
    );
    f.db.exec('DROP TRIGGER fail_vf_deposit');
    assert.throws(
      () =>
        decideRequest(
          f.db,
          f.admin,
          p.id,
          { requestId: 'unconfirmed-new-cash', action: 'approve', expectedVersion: 1, confirmCash: true },
          'test',
        ),
      code('VF_COLLECTION_REVIEW_REQUIRED'),
    );
    decideRequest(
      f.db,
      f.admin,
      p.id,
      {
        requestId: 'confirmed-distinct-cash',
        action: 'approve',
        expectedVersion: 1,
        confirmCash: true,
        confirmIndependent: true,
        paymentSource: 'direct',
      },
      'test',
    );
    assert.equal(f.balance(), 70);
    assert.equal(f.count(), 1);
    // These are explicitly two separate physical payments, not an inferred match by amount.
    decideCollection(f.db, f.admin, f.receipt.id, { decision: 'approve' }, 'test');
    assert.equal(f.balance(), 40);
    assert.equal(f.count(), 2);
  } finally {
    f.db.close();
  }
});
