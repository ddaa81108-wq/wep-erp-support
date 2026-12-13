import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/server/db/database.ts';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { submitRequest, decideRequest, setRate } from '../src/server/vodafone/commands.ts';
import { approveAhramPayAmount, queueAhramPay, recheckAhramPay } from '../src/server/vodafone/ahrampay/queue.ts';
import { processAhramPayJob } from '../src/server/vodafone/ahrampay/worker.ts';
import { settleAhramPay } from '../src/server/vodafone/ahrampay/settle.ts';
import {
  createAhramPayAdapter,
  parseProviderResult,
  type ProviderResult,
} from '../src/server/vodafone/ahrampay/adapter.ts';
import { profile } from '../src/server/vodafone/reads.ts';
import { resultReceipt } from '../src/server/vodafone/receipts.ts';
import { amendTransfer } from '../src/server/vodafone/amendTransfer.ts';
test('owner approves a completed 611 EGP invoice against an original 130 EGP quote exactly once', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    setRate(db, admin, { rate: '4.7', expectedVersion: 1 }, 'test');
    const item = submitRequest(db, clients[0], {
      requestId: randomUUID(), kind: 'transfer', phone: '01012345678', amountEgp: 130, rateVersion: 2,
    }, 'test').item;
    queueAhramPay(db, admin, item.id, { requestId: randomUUID(), expectedVersion: 1 }, 'test');
    const result: ProviderResult = { ...success, amountEgp: 611, senders: [{ phone: '0101****111', amountEgp: 611 }] };
    let sends = 0;
    await processAhramPayJob(db, {
      async submit() { sends++; return result; },
      async lookup() { throw new Error('No lookup needed'); },
    }, () => {});
    const owner = { ...admin, isOwner: true, accountType: 'staff' as const };
    const expectedVersion = db.prepare('SELECT version FROM vf_requests WHERE id=?').get(item.id)?.version;
    const approval = { invoice: result.invoice, originalEgp: 130, executedEgp: 611, executedLyd: 130, expectedVersion };
    assert.throws(() => approveAhramPayAmount(db, admin, item.id, approval));
    assert.throws(() => approveAhramPayAmount(db, owner, item.id, { ...approval, executedEgp: 610 }));
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
    assert.ok(approveAhramPayAmount(db, owner, item.id, approval).length);
    assert.deepEqual(approveAhramPayAmount(db, owner, item.id, approval), []);
    assert.equal(sends, 1);
    assert.equal(profile(db, clients[0]).balanceUnits, 30);
    for (const user of [owner, clients[0]]) {
      const receipt = resultReceipt(db, user, item.id);
      assert.equal(receipt.amountEgp, 611);
      assert.equal(receipt.amountLyd, 130);
      assert.equal(receipt.status, 'completed');
    }
    assert.equal(db.prepare("SELECT COUNT(*) n FROM debt_transactions WHERE amount_units=130 AND note LIKE 'فودافون كاش%'").get()?.n, 1);
  } finally { db.close(); }
});
const success: ProviderResult = {
  invoice: 'ATT-test-1',
  status: 'completed',
  amountEgp: 1045,
  senders: [
    { phone: '01011111111', amountEgp: 600 },
    { phone: '01122222222', amountEgp: 445 },
  ],
  reason: '',
  costLyd: '175.630',
  rate: '5.95',
};
async function fixture() {
  const f = await vodafoneFixture();
  const item = submitRequest(
    f.db,
    f.clients[0],
    { requestId: randomUUID(), kind: 'transfer', phone: '01012345678', amountLyd: 200, rateVersion: 1 },
    'test',
  ).item;
  return { ...f, item };
}
test('AhramPay lost acceptance reply: stable replay, subsequent invoice lookup, exactly one debt and split receipt', async () => {
  const { db, admin, clients, item } = await fixture();
  try {
    assert.throws(() =>
      queueAhramPay(db, clients[0], item.id, { requestId: randomUUID(), expectedVersion: 1 }, 't'),
    );
    for (let i = 0; i < 20; i++)
      queueAhramPay(db, admin, item.id, { requestId: randomUUID(), expectedVersion: 1 }, 't');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_provider_jobs').get()!.n, 1);
    assert.throws(
      () =>
        decideRequest(
          db,
          admin,
          item.id,
          { requestId: randomUUID(), expectedVersion: 2, action: 'cancel', reason: 'الرقم غير صحيح' },
          't',
        ),
      /موجهة/,
    );
    assert.throws(() =>
      amendTransfer(
        db,
        clients[0],
        item.id,
        { requestId: randomUUID(), expectedVersion: 2, phone: '01099999999', amountLyd: 200, rateVersion: 1 },
        't',
      ),
    );
    let posts = 0,
      lookups = 0;
    const keys: string[] = [];
    const adapter = {
      async submit(p: { idempotencyKey: string }) {
        keys.push(p.idempotencyKey);
        posts++;
        if (posts === 1) throw new Error('lost reply');
        return { ...success, status: 'pending' as const, senders: [] };
      },
      async lookup(invoice: string) {
        lookups++;
        assert.equal(invoice, success.invoice);
        return success;
      },
    };
    const start = Date.now();
    await processAhramPayJob(db, adapter, () => {}, start);
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
    await processAhramPayJob(db, adapter, () => {}, start + 60000);
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
    await processAhramPayJob(db, adapter, () => {}, start + 120000);
    for (let i = 0; i < 20; i++) settleAhramPay(db, item.id, success);
    assert.equal(posts, 2);
    assert.equal(lookups, 1);
    assert.equal(keys[0], keys[1]);
    assert.equal(profile(db, clients[0]).balanceUnits, 100);
    assert.equal(resultReceipt(db, clients[0], item.id).senders?.length, 2);
    assert.equal(
      db.prepare("SELECT COUNT(*) n FROM debt_transactions WHERE note LIKE 'فودافون كاش%' ").get()!.n,
      1,
    );
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    assert.throws(
      () => settleAhramPay(db, item.id, { ...success, status: 'cancelled_by_admin' }),
      /TERMINAL_CONFLICT/,
    );
    assert.equal(profile(db, clients[0]).balanceUnits, 100);
  } finally {
    db.close();
  }
});
test('AhramPay rejection has no debt; mismatched amount goes to review without posting', async () => {
  for (const mismatch of [false, true]) {
    const { db, admin, clients, item } = await fixture();
    try {
      queueAhramPay(db, admin, item.id, { requestId: randomUUID(), expectedVersion: 1 }, 't');
      const result = {
        ...success,
        amountEgp: mismatch ? 1000 : 1045,
        status: 'rejected' as const,
        reason: 'المحفظة غير متاحة',
      };
      await processAhramPayJob(
        db,
        {
          async submit() {
            return result;
          },
          async lookup() {
            return result;
          },
        },
        () => {},
      );
      assert.equal(profile(db, clients[0]).balanceUnits, -100);
      assert.equal(
        db.prepare('SELECT state FROM vf_provider_jobs').get()!.state,
        mismatch ? 'review' : 'rejected',
      );
      if (!mismatch) assert.equal(resultReceipt(db, clients[0], item.id).senderPhone, null);
    } finally {
      db.close();
    }
  }
});
test('AhramPay adapter uses exact contract, private key header, no redirects and strict completion validation', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const adapter = createAhramPayAdapter(
    'https://sandbox.ahrampay.test/api/v1/merchant',
    'synthetic-key',
    async (url, init) => {
      calls.push({ url: String(url), init: init! });
      return new Response(
        JSON.stringify({
          status: 'success',
          data: {
            invoice_number: 'ATT-1',
            status: 'pending',
            amount_egp: 1000,
            cost_lyd: 168.067,
            exchange_rate: 5.95,
          },
        }),
      );
    },
  );
  await adapter.submit({
    externalReference: 'id',
    idempotencyKey: 'stable-key',
    recipientPhone: '01012345678',
    amountEgp: '1000',
    currency: 'EGP',
  });
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    target_number: '01012345678',
    amount: 1000,
    transfer_type: 'vodafone',
  });
  assert.equal((calls[0].init.headers as Record<string, string>)['Idempotency-Key'], 'stable-key');
  assert.equal(calls[0].init.redirect, 'error');
  const resultWithDirectionMarks = parseProviderResult({
    status: 'success',
    data: {
      reference_id: 'ATT-1',
      status: 'completed',
      amount_egp: 100,
      executed_numbers: [],
      executor_number: '\u200e01011111111\u200e',
    },
  });
  assert.equal(resultWithDirectionMarks.invoice, 'ATT-1');
  assert.deepEqual(resultWithDirectionMarks.senders, [{ phone: '01011111111', amountEgp: 100 }]);
  const masked = parseProviderResult({
    status: 'success',
    data: {
      reference_id: 'ATT-2',
      status: 'completed',
      amount_egp: 100,
      executed_numbers: [],
      executor_number: '\u200e0101****111\u200e',
    },
  });
  assert.deepEqual(masked.senders, [{ phone: '0101****111', amountEgp: 100 }]);
  assert.throws(() => createAhramPayAdapter('http://host', 'key'));
  assert.throws(() => createAhramPayAdapter('https://example.invalid', 'key'));
  assert.throws(() =>
    parseProviderResult({
      status: 'success',
      data: {
        invoice_number: 'ATT-1',
        status: 'completed',
        amount_egp: 1000,
        executed_numbers: [{ phone_number: '01011111111', amount_egp: 999 }],
      },
    }),
  );
  assert.throws(() =>
    parseProviderResult({
      status: 'success',
      data: { invoice_number: 'ATT-1', status: 'surprise', amount_egp: 1000 },
    }),
  );
});
test('AhramPay concurrency lease and unknown replay expiry prevent duplicate dispatch', async () => {
  const { db, admin, item } = await fixture();
  try {
    queueAhramPay(db, admin, item.id, { requestId: randomUUID(), expectedVersion: 1 }, 't');
    let calls = 0;
    const adapter = {
      async submit() {
        calls++;
        await new Promise((r) => setTimeout(r, 30));
        throw new Error('timeout');
      },
      async lookup() {
        throw new Error('unexpected');
      },
    };
    await Promise.all(Array.from({ length: 20 }, () => processAhramPayJob(db, adapter, () => {})));
    assert.equal(calls, 1);
    await processAhramPayJob(db, adapter, () => {}, Date.now() + 16 * 60000);
    assert.equal(calls, 1);
    assert.equal(db.prepare('SELECT state FROM vf_provider_jobs').get()!.state, 'review');
  } finally {
    db.close();
  }
});

test('AhramPay worker resumes a persisted invoice after restart without a second POST', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ahrampay-restart-')), 'test.sqlite');
  const f = await vodafoneFixture(path);
  const item = submitRequest(
    f.db,
    f.clients[0],
    { requestId: randomUUID(), kind: 'transfer', phone: '01012345678', amountLyd: 200, rateVersion: 1 },
    't',
  ).item;
  queueAhramPay(f.db, f.admin, item.id, { requestId: randomUUID(), expectedVersion: 1 }, 't');
  await processAhramPayJob(
    f.db,
    {
      async submit() {
        return { ...success, status: 'pending', senders: [] };
      },
      async lookup() {
        throw new Error('unexpected');
      },
    },
    () => {},
  );
  f.db.close();
  const db = openDatabase(path);
  try {
    let posts = 0;
    await processAhramPayJob(
      db,
      {
        async submit() {
          posts++;
          return success;
        },
        async lookup() {
          return { ...success, costLyd: null, rate: null };
        },
      },
      () => {},
      Date.now() + 120000,
    );
    assert.equal(posts, 0);
    assert.equal(profile(db, f.clients[0]).balanceUnits, 100);
    const saved = JSON.parse(
      String(db.prepare('SELECT result_json FROM vf_provider_jobs').get()!.result_json),
    );
    assert.equal(saved.costLyd, '175.630');
    assert.equal(saved.rate, '5.95');
  } finally {
    db.close();
  }
});
test('AhramPay 60 transfers and 600 result replays reconcile to the original LYD quote', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    for (let i = 0; i < 60; i++) {
      const item = submitRequest(
        db,
        clients[0],
        {
          requestId: randomUUID(),
          kind: 'transfer',
          phone: '010' + String(i).padStart(8, '0'),
          amountLyd: 200,
          rateVersion: 1,
        },
        't',
      ).item;
      queueAhramPay(db, admin, item.id, { requestId: randomUUID(), expectedVersion: 1 }, 't');
      for (let j = 0; j < 10; j++) settleAhramPay(db, item.id, { ...success, invoice: 'ATT-' + i });
    }
    assert.equal(profile(db, clients[0]).balanceUnits, 11900);
    assert.equal(
      db.prepare("SELECT COUNT(*) n FROM debt_transactions WHERE note LIKE 'فودافون كاش%'").get()!.n,
      60,
    );
    assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally {
    db.close();
  }
});

test('AhramPay review resumes by invoice only; publication failures cannot reopen a completed debt', async () => {
  const { db, admin, clients, item } = await fixture();
  try {
    queueAhramPay(db, admin, item.id, { requestId: randomUUID(), expectedVersion: 1 }, 't');
    assert.throws(() => recheckAhramPay(db, admin, item.id, { requestId: randomUUID() }, 't'), /فاتورة/);
    await processAhramPayJob(
      db,
      {
        async submit() {
          return { ...success, amountEgp: 1000 };
        },
        async lookup() {
          throw new Error('unexpected');
        },
      },
      () => {},
    );
    assert.equal(db.prepare('SELECT state FROM vf_provider_jobs').get()!.state, 'review');
    assert.throws(() => recheckAhramPay(db, clients[0], item.id, { requestId: randomUUID() }, 't'));
    recheckAhramPay(db, admin, item.id, { requestId: randomUUID() }, 't');
    let posts = 0;
    await processAhramPayJob(
      db,
      {
        async submit() {
          posts++;
          return success;
        },
        async lookup() {
          return { ...success, senders: [{ phone: '0101****111', amountEgp: success.amountEgp }] };
        },
      },
      () => {
        throw new Error('notification offline');
      },
    );
    assert.equal(posts, 0);
    assert.equal(profile(db, clients[0]).balanceUnits, 100);
    assert.equal(db.prepare('SELECT state FROM vf_provider_jobs').get()!.state, 'completed');
    assert.equal(db.prepare('SELECT sender_phone FROM vf_requests WHERE id=?').get(item.id)!.sender_phone, '');
    assert.equal(resultReceipt(db, clients[0], item.id).senders?.[0].phone, '0101****111');
  } finally {
    db.close();
  }
});
