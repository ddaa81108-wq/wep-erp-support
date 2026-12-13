import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { vodafoneFixture, testProof } from './helpers/vodafoneFixture.ts';
import { submitRequest, decideRequest, setRate } from '../src/server/vodafone/commands.ts';
import { inviteClient, registerClient, decideAccount } from '../src/server/vodafone/accounts.ts';
import { profile, listRequests } from '../src/server/vodafone/reads.ts';
import { guardVodafoneAccess } from '../src/server/vodafone/routes.ts';
import { requestRow } from '../src/server/vodafone/support.ts';
import { customerAccount, customerBalance } from '../src/server/domain/customerAccountRepository.ts';
import { EventHub, latestEventSequence } from '../src/server/events.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { hash } from '../src/server/vodafone/support.ts';
import { HttpError } from '../src/server/http/errors.ts';
const code = (value: string) => (e: unknown) => e instanceof HttpError && e.code === value;
test('Vodafone completion notice includes an older request outside the register page and stays customer-scoped', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    const [customer, other] = clients;
    const save = (index: number) => submitRequest(db, customer, {
      requestId: randomUUID(), kind: 'transfer', amountLyd: 20,
      phone: '010' + String(index).padStart(8, '0'), rateVersion: 1,
    }, 'test').item;
    const older = save(0);
    for (let i = 1; i <= 50; i++) {
      decideRequest(db, admin, save(i).id, {
        requestId: randomUUID(), action: 'cancel', expectedVersion: 1, reason: 'سبب آخر: اختبار الإلغاء',
      }, 'test');
    }
    decideRequest(db, admin, older.id, {
      requestId: randomUUID(), action: 'complete', expectedVersion: 1,
      senderPhone: '1234', confirmExecution: true,
    }, 'test');
    const url = new URL('http://test?kind=transfer');
    const page = listRequests(db, customer, url);
    assert.ok(!page.items.some((item) => item.id === older.id));
    assert.equal(page.recentCompletions?.[0]?.id, older.id);
    assert.deepEqual(listRequests(db, other, url).recentCompletions, []);
    assert.equal(listRequests(db, admin, url).recentCompletions, undefined);
  } finally {
    db.close();
  }
});
test('VF 120 financial operations: shared ledger, credit/debt crossing, immutable quote and exactly-once replay', async () => {
  const { db, admin, clients, cards } = await vodafoneFixture();
  try {
    let balance = -100;
    const user = clients[0];
    for (let i = 0; i < 120; i++) {
      const kind = i % 3 === 0 ? 'payment' : 'transfer',
        amount = (i % 17) + 1;
      const body = {
        requestId: randomUUID(),
        kind,
        amountLyd: amount,
        phone: '010' + String(i).padStart(8, '0'),
        rateVersion: 1,
      };
      const request = submitRequest(db, user, body, 'test').item;
      assert.equal(profile(db, user).balanceUnits, balance, 'pending has no financial effect');
      const decision = {
        requestId: randomUUID(),
        action: kind === 'transfer' ? 'complete' : 'approve',
        expectedVersion: 1,
        proof: testProof,
        senderPhone: '1234',
        confirmExecution: true,
        confirmCash: true,
      };
      for (let repeat = 0; repeat < 20; repeat++) {
        const saved = decideRequest(
          db,
          admin,
          request.id,
          { ...decision, reason: 'الرقم غير صحيح' },
          'test',
        ).item;
        assert.equal(saved.id, request.id);
        assert.equal(saved.reason, '');
        assert.equal(submitRequest(db, user, body, 'retry').item.id, request.id);
      }
      balance += kind === 'transfer' ? amount : -amount;
      const card = customerAccount(db, cards[0], admin.organizationId);
      assert.equal(card.currentBalanceUnits, balance);
      assert.equal(profile(db, user).balanceUnits, balance);
      assert.equal(customerBalance(db, card.cycleId), balance);
    }
    assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_requests').get()!.n, 120);
    assert.equal(
      db.prepare("SELECT COUNT(*) n FROM debt_transactions WHERE note LIKE 'فودافون كاش%'").get()!.n,
      120,
    );
    assert.equal(profile(db, clients[1]).balanceUnits, 100);
    const page = listRequests(db, user, new URL('http://test'));
    assert.equal(page.items.length, 50);
    assert.ok(page.nextCursor);
    assert.equal(listRequests(db, user, new URL('http://test?before=' + page.nextCursor)).items.length, 50);
    const quoted = submitRequest(
      db,
      user,
      {
        requestId: 'frozen-quote-request',
        kind: 'transfer',
        amountLyd: 101,
        phone: '٠١٠١٢٣٤٥٦٧٨',
        rateVersion: 1,
      },
      'test',
    ).item;
    assert.equal(quoted.egpUnits, 527);
    setRate(db, admin, { rate: '6', expectedVersion: 1 }, 'test');
    assert.equal(
      submitRequest(
        db,
        user,
        {
          requestId: 'frozen-quote-request',
          kind: 'transfer',
          amountLyd: 101,
          phone: '01012345678',
          rateVersion: 1,
        },
        'retry',
      ).item.rateMicros,
      5225000,
    );
    assert.throws(
      () =>
        submitRequest(
          db,
          user,
          {
            requestId: 'stale-rate-request',
            kind: 'transfer',
            amountLyd: 101,
            phone: '01012345678',
            rateVersion: 1,
          },
          'test',
        ),
      code('VF_RATE_CHANGED'),
    );
    assert.throws(
      () =>
        submitRequest(
          db,
          user,
          {
            requestId: 'frozen-quote-request',
            kind: 'transfer',
            amountLyd: 102,
            phone: '01012345678',
            rateVersion: 1,
          },
          'test',
        ),
      code('VF_KEY_REUSED'),
    );
  } finally {
    db.close();
  }
});
test('VF cash full/partial/overpay, rejection and cancellation never create unintended postings', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    for (const amount of [20, 80, 50]) {
      const r = submitRequest(
        db,
        clients[1],
        { requestId: randomUUID(), kind: 'payment', amountLyd: amount },
        'test',
      ).item;
      decideRequest(
        db,
        admin,
        r.id,
        { requestId: randomUUID(), action: 'approve', expectedVersion: 1, confirmCash: true },
        'test',
      );
    }
    assert.equal(profile(db, clients[1]).balanceUnits, -50);
    for (const kind of ['transfer', 'payment']) {
      const r = submitRequest(
        db,
        clients[1],
        { requestId: randomUUID(), kind, amountLyd: 10, phone: '01112345678', rateVersion: 1 },
        'test',
      ).item;
      decideRequest(
        db,
        admin,
        r.id,
        {
          requestId: randomUUID(),
          action: kind === 'transfer' ? 'cancel' : 'reject',
          expectedVersion: 1,
          reason: 'الرقم غير صحيح',
        },
        'test',
      );
      assert.equal(profile(db, clients[1]).balanceUnits, -50);
      assert.throws(
        () =>
          decideRequest(
            db,
            admin,
            r.id,
            { requestId: randomUUID(), action: 'approve', expectedVersion: 2, confirmCash: true },
            'test',
          ),
        code('VF_FINAL'),
      );
    }
  } finally {
    db.close();
  }
});
test('VF link, API and realtime isolation hold even when customer permissions/role are tampered with', async () => {
  const { db, admin, clients, cards } = await vodafoneFixture();
  try {
    const r = submitRequest(
      db,
      clients[0],
      { requestId: randomUUID(), kind: 'payment', amountLyd: 10 },
      'test',
    ).item;
    assert.throws(() => requestRow(db, clients[1], r.id));
    assert.equal(listRequests(db, clients[1], new URL('http://test')).items.length, 0);
    assert.throws(() => inviteClient(db, admin, { customerId: cards[0] }, 'test'), code('VF_ALREADY_LINKED'));
    assert.throws(
      () => db.prepare('UPDATE vf_accounts SET customer_id=? WHERE user_id=?').run(cards[1], clients[0].id),
      /immutable/,
    );
    assert.throws(
      () =>
        submitRequest(
          db,
          clients[0],
          { requestId: randomUUID(), kind: 'payment', amountLyd: 10, currency: 'EGP' },
          'test',
        ),
      code('VF_FIELD_NOT_ALLOWED'),
    );
    const forged = {
      ...clients[0],
      role: 'admin' as const,
      permissions: new Set(['debts.read', 'debts.write']),
    };
    for (const path of [
      '/api/customers',
      '/api/companies',
      '/api/events',
      '/api/users',
      '/api/reports',
      '/api/personal-vault/status',
    ])
      assert.throws(() => guardVodafoneAccess(forged, path));
    assert.throws(() => setRate(db, forged, { rate: 1, expectedVersion: 1 }, 'test'));
    const session = createSession(db, clients[0].id, '1', 12),
      hub = new EventHub(db),
      after = latestEventSequence(db, admin.organizationId);
    submitRequest(db, clients[1], { requestId: randomUUID(), kind: 'payment', amountLyd: 20 }, 'test');
    submitRequest(db, clients[0], { requestId: randomUUID(), kind: 'payment', amountLyd: 21 }, 'test');
    const changes = hub.changesAfter(after, { userId: clients[0].id, sessionTokenHash: hash(session.token) });
    const text = JSON.stringify(changes);
    assert.ok(!text.includes(clients[1].id));
    assert.ok(!text.includes(cards[1]));
    assert.ok(!text.includes('amountLyd'));
    decideAccount(db, admin, clients[0].id, { action: 'disable', expectedVersion: 2 }, 'test');
    assert.equal(hub.changesAfter(0, { userId: clients[0].id, sessionTokenHash: hash(session.token) }), null);
    assert.throws(() => profile(db, clients[0]));
  } finally {
    db.close();
  }
});
test('VF financial posting and screenshot are rolled back together after a database failure', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    const r = submitRequest(
      db,
      clients[0],
      { requestId: randomUUID(), kind: 'transfer', amountLyd: 50, phone: '01212345678', rateVersion: 1 },
      'test',
    ).item;
    const action = {
      requestId: randomUUID(),
      action: 'complete',
      expectedVersion: 1,
      proof: testProof,
      senderPhone: '1234',
      confirmExecution: true,
    };
    db.exec(
      "CREATE TEMP TRIGGER fail_vf_update BEFORE UPDATE ON vf_requests BEGIN SELECT RAISE(ABORT,'test_failure'); END",
    );
    assert.throws(() => decideRequest(db, admin, r.id, action, 'test'), /test_failure/);
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_proofs').get()!.n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_actions').get()!.n, 0);
    db.exec('DROP TRIGGER fail_vf_update');
    decideRequest(db, admin, r.id, action, 'retry');
    assert.equal(profile(db, clients[0]).balanceUnits, -50);
    assert.throws(() => db.prepare('UPDATE vf_requests SET lyd_units=1 WHERE id=?').run(r.id), /vf_/);
  } finally {
    db.close();
  }
});
test('VF invite is single-use, password belongs to client, pending account cannot transact', async () => {
  const { db, admin, clients, cards } = await vodafoneFixture();
  try {
    decideAccount(db, admin, clients[1].id, { action: 'disable', expectedVersion: 2 }, 'test');
    const invite = inviteClient(db, admin, { customerId: cards[1] }, 'test');
    const input = {
      invite: invite.token,
      username: 'vf-pending',
      displayName: 'Pending Client',
      password: 'SyntheticPassword123!',
      confirmPassword: 'SyntheticPassword123!',
    };
    const r = await registerClient(db, input, 'test');
    await assert.rejects(() => registerClient(db, input, 'test'));
    const user = { ...clients[1], id: r.userId };
    assert.equal(profile(db, user).balanceUnits, null);
    assert.throws(() =>
      submitRequest(db, user, { requestId: randomUUID(), kind: 'payment', amountLyd: 10 }, 'test'),
    );
    decideAccount(db, admin, user.id, { action: 'approve', expectedVersion: 1 }, 'test');
    assert.equal(profile(db, user).balanceUnits, 100);
  } finally {
    db.close();
  }
});
