import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { vodafoneFixture, testProof } from './helpers/vodafoneFixture.ts';
import { submitRequest, decideRequest } from '../src/server/vodafone/commands.ts';
import { prepareDispatch } from '../src/server/vodafone/executors.ts';
import { resultReceipt } from '../src/server/vodafone/receipts.ts';
import { profile, listRequests } from '../src/server/vodafone/reads.ts';
test('VF results contain immutable genuine decision details; cancelled results never contain a sender', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    let phoneIndex = 0;
    for (const senderPhone of ['1234', '01012345678', '+201012345678', '١٢٣٤']) {
      const target = '011' + String(++phoneIndex).padStart(8, '0');
      const request = submitRequest(
        db,
        clients[0],
        { requestId: randomUUID(), kind: 'transfer', amountLyd: 100, phone: target, rateVersion: 1 },
        'test',
      ).item;
      assert.throws(() => resultReceipt(db, clients[0], request.id));
      assert.throws(() =>
        decideRequest(
          db,
          admin,
          request.id,
          {
            requestId: randomUUID(),
            action: 'complete',
            expectedVersion: 1,
            proof: testProof,
            confirmExecution: true,
            senderPhone: '12<script>',
          },
          'test',
        ),
      );
      const action = {
        requestId: randomUUID(),
        action: 'complete',
        expectedVersion: 1,
        proof: testProof,
        confirmExecution: true,
        senderPhone,
      };
      const completed = decideRequest(db, admin, request.id, action, 'test').item;
      const receipt = resultReceipt(db, clients[0], request.id);
      assert.equal(receipt.status, 'completed');
      assert.equal(receipt.recipientPhone, target);
      assert.equal(receipt.amountEgp, 522);
      assert.equal(receipt.completedAt, completed.updatedAt);
      assert.ok(['1234', '01012345678'].includes(receipt.senderPhone!));
      assert.deepEqual(resultReceipt(db, admin, request.id), receipt);
      assert.throws(() => resultReceipt(db, clients[1], request.id));
      assert.deepEqual(decideRequest(db, admin, request.id, action, 'retry').item, completed);
    }
    const request = submitRequest(
      db,
      clients[0],
      { requestId: randomUUID(), kind: 'transfer', amountLyd: 30, phone: '01012345678', rateVersion: 1 },
      'test',
    ).item;
    const before = profile(db, clients[0]).balanceUnits;
    decideRequest(
      db,
      admin,
      request.id,
      {
        requestId: randomUUID(),
        action: 'cancel',
        expectedVersion: 1,
        reason: 'الرقم غير صحيح',
        senderPhone: '01099999999',
      },
      'test',
    );
    const failed = resultReceipt(db, clients[0], request.id);
    assert.equal(failed.status, 'cancelled');
    assert.equal(failed.senderPhone, null);
    assert.equal(failed.recipientPhone, '01012345678');
    assert.equal(profile(db, clients[0]).balanceUnits, before);
    const cash = submitRequest(
      db,
      clients[0],
      { requestId: randomUUID(), kind: 'payment', amountLyd: 100 },
      'test',
    ).item;
    assert.throws(() => resultReceipt(db, admin, cash.id));
  } finally {
    db.close();
  }
});
test('VF executor preparation freezes EGP payload and stable key, replays, never sends or posts, and cancels safely', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    const request = submitRequest(
      db,
      clients[0],
      { requestId: randomUUID(), kind: 'transfer', amountLyd: 1000000, phone: '01012345678', rateVersion: 1 },
      'test',
    ).item;
    const input = { requestId: randomUUID(), providerKey: 'executor-one', expectedVersion: 1 };
    assert.throws(() => prepareDispatch(db, clients[0], request.id, input, 'test'));
    assert.throws(() =>
      prepareDispatch(db, admin, request.id, { ...input, providerKey: 'http://127.0.0.1:4310' }, 'test'),
    );
    const first = prepareDispatch(db, admin, request.id, input, 'test');
    assert.equal(first.sent, false);
    assert.equal(first.state, 'prepared');
    assert.equal(first.payload.amountEgp, '5225000');
    assert.equal(first.payload.currency, 'EGP');
    assert.equal(first.payload.idempotencyKey, 'vf-exec:' + request.id);
    for (let i = 0; i < 20; i++)
      assert.deepEqual(
        prepareDispatch(db, admin, request.id, { ...input, requestId: randomUUID() }, 'retry').payload,
        first.payload,
      );
    assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_dispatches').get()!.n, 1);
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
    assert.throws(() =>
      prepareDispatch(db, admin, request.id, { ...input, providerKey: 'executor-two' }, 'test'),
    );
    const snapshot = listRequests(db, admin, new URL('http://test?kind=transfer')).items[0];
    assert.equal(snapshot.dispatchState, 'prepared');
    assert.equal(snapshot.status, 'pending', 'Preparing an unconfigured API must not claim execution');
    assert.equal(snapshot.version, 2);
    decideRequest(
      db,
      admin,
      request.id,
      {
        requestId: randomUUID(),
        action: 'cancel',
        expectedVersion: 2,
        reason: 'الشبكة غير متاحة؛ يُرجى المحاولة لاحقًا',
      },
      'test',
    );
    assert.equal(prepareDispatch(db, admin, request.id, input, 'retry').state, 'cancelled');
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
    assert.equal(listRequests(db, admin, new URL('http://test?kind=payment')).items.length, 0);
  } finally {
    db.close();
  }
});
