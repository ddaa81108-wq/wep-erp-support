import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { submitRequest, decideRequest } from '../src/server/vodafone/commands.ts';
import { profile } from '../src/server/vodafone/reads.ts';
import { resultReceipt } from '../src/server/vodafone/receipts.ts';
test('admin confirmation without upload: sender+confirmation required; 20 retries post one debt and no proof', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    const r = submitRequest(
      db,
      clients[0],
      {
        requestId: 'no-proof-transfer',
        kind: 'transfer',
        phone: '01012345678',
        amountLyd: 200,
        rateVersion: 1,
      },
      'test',
    ).item;
    decideRequest(
      db,
      admin,
      r.id,
      { requestId: 'no-proof-start', action: 'start', expectedVersion: 1 },
      'test',
    );
    const body = {
      requestId: 'no-proof-complete',
      action: 'complete',
      expectedVersion: 2,
      senderPhone: '1234',
      confirmExecution: true,
    };
    for (const bad of [
      { confirmExecution: false },
      { senderPhone: '' },
      { senderPhone: '123' },
      { senderPhone: '12345' },
      { senderPhone: '01312345678' },
    ])
      assert.throws(() => decideRequest(db, admin, r.id, { ...body, ...bad }, 'test'));
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
    for (let i = 0; i < 20; i++)
      assert.equal(decideRequest(db, admin, r.id, body, 'retry').item.status, 'completed');
    assert.equal(profile(db, clients[0]).balanceUnits, 100);
    assert.equal(db.prepare('SELECT count(*) n FROM vf_proofs').get()!.n, 0);
    assert.equal(
      db.prepare('SELECT count(*) n FROM vf_requests WHERE ledger_transaction_id IS NOT NULL').get()!.n,
      1,
    );
    assert.equal(resultReceipt(db, clients[0], r.id).senderPhone, '1234');
    assert.throws(() => decideRequest(db, clients[0], r.id, body, 'test'));
  } finally {
    db.close();
  }
});
test('cancel after execution has reason but no sender/debt; entire completion rolls back after write failure without image', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    const make = (id: string, phone: string) =>
      submitRequest(
        db,
        clients[0],
        { requestId: id, kind: 'transfer', phone, amountLyd: 100, rateVersion: 1 },
        'test',
      ).item;
    const r = make('no-proof-cancel-1', '01112345678');
    decideRequest(
      db,
      admin,
      r.id,
      { requestId: 'no-proof-start-1', action: 'start', expectedVersion: 1 },
      'test',
    );
    decideRequest(
      db,
      admin,
      r.id,
      {
        requestId: 'no-proof-cancel-2',
        action: 'cancel',
        expectedVersion: 2,
        reason: 'سبب آخر: المحفظة متوقفة مؤقتًا',
        senderPhone: '1234',
      },
      'test',
    );
    const receipt = resultReceipt(db, clients[0], r.id);
    assert.equal(receipt.senderPhone, null);
    assert.equal(receipt.reason, 'سبب آخر: المحفظة متوقفة مؤقتًا');
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
    const next = make('no-proof-rollback', '01212345678'),
      body = {
        requestId: 'no-proof-fail-once',
        action: 'complete',
        expectedVersion: 1,
        confirmExecution: true,
        senderPhone: '01012345678',
      };
    db.exec(
      "CREATE TEMP TRIGGER no_proof_fail BEFORE UPDATE ON vf_requests BEGIN SELECT RAISE(ABORT,'simulated_failure'); END",
    );
    assert.throws(() => decideRequest(db, admin, next.id, body, 'test'));
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
    assert.equal(
      db.prepare('SELECT ledger_transaction_id FROM vf_requests WHERE id=?').get(next.id)!
        .ledger_transaction_id,
      null,
    );
    db.exec('DROP TRIGGER no_proof_fail');
    decideRequest(db, admin, next.id, body, 'retry');
    assert.equal(profile(db, clients[0]).balanceUnits, 0);
  } finally {
    db.close();
  }
});
