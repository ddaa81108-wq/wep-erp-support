import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vodafoneFixture, testProof } from './helpers/vodafoneFixture.ts';
import { submitRequest, decideRequest, setRate } from '../src/server/vodafone/commands.ts';
import { decideAccount } from '../src/server/vodafone/accounts.ts';
import { profile } from '../src/server/vodafone/reads.ts';
import { adminRates } from '../src/server/vodafone/pricing.ts';
import { createClientAccount } from '../src/server/vodafone/createAccount.ts';
import { createCustomer } from '../src/server/domain/customers.ts';
const fails = (code: string) => (error: unknown) =>
  !!error && typeof error === 'object' && 'code' in error && error.code === code;
test('three isolated tiers: private quote, no price spoofing, stale tier/rate rejected, frozen quotes and safe replay', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    setRate(db, admin, { tier: 2, rate: '5', expectedVersion: 0 }, 'test');
    setRate(db, admin, { tier: 3, rate: '6.25', expectedVersion: 0 }, 'test');
    assert.deepEqual(
      adminRates(db, admin.organizationId).map((r) => r.rateMicros),
      [5225000, 5000000, 6250000],
    );
    assert.throws(() => setRate(db, clients[0], { tier: 2, rate: '1', expectedVersion: 1 }, 'test'));
    for (const tier of [0, 4, '2', null])
      assert.throws(
        () => setRate(db, admin, { tier, rate: '1', expectedVersion: 0 }, 'test'),
        fails('VF_TIER'),
      );
    const old = profile(db, clients[0]);
    const version = Number(
      db.prepare('SELECT version FROM vf_accounts WHERE user_id=?').get(clients[0].id)!.version,
    );
    decideAccount(
      db,
      admin,
      clients[0].id,
      { action: 'price-tier', priceTier: 2, expectedVersion: version },
      'test',
    );
    const p = profile(db, clients[0]);
    assert.equal(p.rateMicros, 5000000);
    assert.equal(profile(db, clients[1]).rateMicros, 5225000);
    assert.ok(!JSON.stringify(p).includes('tier'));
    assert.ok(!JSON.stringify(p).includes('Tier'));
    const body = {
      requestId: 'tier-egp-1',
      kind: 'transfer',
      phone: '01012345678',
      amountEgp: 1000,
      rateVersion: p.rateVersion,
      rateQuote: p.rateQuote,
    };
    assert.throws(
      () => submitRequest(db, clients[0], { ...body, rateQuote: old.rateQuote }, 'test'),
      fails('VF_RATE_CHANGED'),
    );
    assert.throws(
      () => submitRequest(db, clients[0], { ...body, rateQuote: undefined }, 'test'),
      fails('VF_RATE_CHANGED'),
    );
    assert.throws(
      () => submitRequest(db, clients[0], { ...body, priceTier: 3 }, 'test'),
      fails('VF_FIELD_NOT_ALLOWED'),
    );
    assert.throws(
      () => submitRequest(db, clients[0], { ...body, amountLyd: 1 }, 'test'),
      fails('VF_AMOUNT_SOURCE'),
    );
    const result = submitRequest(db, clients[0], body, 'test').item;
    assert.equal(result.egpUnits, 1000);
    assert.equal(result.lydUnits, 200);
    assert.equal(p.balanceUnits, -100);
    setRate(db, admin, { tier: 2, rate: '5.5', expectedVersion: 1 }, 'test');
    assert.equal(submitRequest(db, clients[0], body, 'retry').item.id, result.id);
    assert.equal(submitRequest(db, clients[0], body, 'retry').item.rateMicros, 5000000);
    assert.throws(
      () =>
        submitRequest(db, clients[0], { ...body, requestId: 'tier-stale-new', phone: '01112345678' }, 'test'),
      fails('VF_RATE_CHANGED'),
    );
    const action = {
      requestId: 'tier-complete',
      action: 'complete',
      expectedVersion: 1,
      proof: testProof,
      senderPhone: '1234',
      confirmExecution: true,
    };
    for (let i = 0; i < 20; i++) decideRequest(db, admin, result.id, action, 'test');
    assert.equal(profile(db, clients[0]).balanceUnits, 100);
    assert.equal(db.prepare('SELECT count(*) n FROM vf_requests').get()!.n, 1);
  } finally {
    db.close();
  }
});
test('Egyptian input preserved, conversions use integer floor, inputs bounded and deposits independent of tier', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    const p = profile(db, clients[0]);
    let i = 0;
    for (const amount of [6, 10, 100, 1000, 1000000, 9999999]) {
      const body = {
        requestId: 'conversion-' + i,
        kind: 'transfer',
        phone: '012' + String(i++).padStart(8, '0'),
        amountEgp: amount,
        rateVersion: p.rateVersion,
        rateQuote: p.rateQuote,
      };
      const r = submitRequest(db, clients[0], body, 'test').item;
      assert.equal(r.egpUnits, amount);
      assert.equal(r.lydUnits, Number((BigInt(amount) * 1000000n) / 5225000n));
    }
    const r = submitRequest(
      db,
      clients[0],
      {
        requestId: 'conversion-lyd',
        kind: 'transfer',
        phone: '01512345678',
        amountLyd: 1000,
        rateVersion: p.rateVersion,
        rateQuote: p.rateQuote,
      },
      'test',
    ).item;
    assert.equal(r.egpUnits, 5225);
    assert.equal(r.lydUnits, 1000);
    for (const value of [0, -1, 1.2, Number.MAX_SAFE_INTEGER + 1])
      assert.throws(() =>
        submitRequest(
          db,
          clients[0],
          {
            requestId: 'invalid-conversion-' + value,
            kind: 'transfer',
            phone: '01011111111',
            amountEgp: value,
            rateVersion: p.rateVersion,
            rateQuote: p.rateQuote,
          },
          'test',
        ),
      );
    assert.throws(
      () =>
        submitRequest(
          db,
          clients[0],
          {
            requestId: 'tiny-egp-input',
            kind: 'transfer',
            phone: '01011111111',
            amountEgp: 1,
            rateVersion: p.rateVersion,
            rateQuote: p.rateQuote,
          },
          'test',
        ),
      fails('VF_AMOUNT'),
    );
    const v = Number(
      db.prepare('SELECT version FROM vf_accounts WHERE user_id=?').get(clients[0].id)!.version,
    );
    decideAccount(
      db,
      admin,
      clients[0].id,
      { action: 'price-tier', priceTier: 3, expectedVersion: v },
      'test',
    );
    assert.equal(profile(db, clients[0]).rateMicros, null);
    const pay = submitRequest(
      db,
      clients[0],
      { requestId: 'tier-deposit-1', kind: 'payment', amountLyd: 1234 },
      'test',
    ).item;
    assert.equal(pay.lydUnits, 1234);
    assert.equal(pay.egpUnits, null);
    decideRequest(
      db,
      admin,
      pay.id,
      { requestId: 'approve-tier-deposit', action: 'approve', expectedVersion: 1, confirmCash: true },
      'test',
    );
    assert.equal(profile(db, clients[0]).balanceUnits, -1334);
  } finally {
    db.close();
  }
});
test('admin selects tier at account creation without exposing it in customer profile', async () => {
  const { db, admin } = await vodafoneFixture();
  try {
    const id = String(
      (
        createCustomer(
          db,
          admin,
          { name: 'عميل مستوى ثالث', openingBalance: 0, requestId: 'new-tier-card' },
          'test',
        ).body.customer as { id: string }
      ).id,
    );
    const body = {
      requestId: 'new-tier-account',
      customerId: id,
      email: 'tier3@example.test',
      displayName: 'عميل ثالث',
      temporaryPassword: 'SyntheticTemp123!',
      priceTier: 3,
    };
    const saved = await createClientAccount(db, admin, body, 'test');
    assert.equal(saved.account.priceTier, 3);
    assert.equal(db.prepare('SELECT price_tier FROM vf_accounts WHERE customer_id=?').get(id)!.price_tier, 3);
    assert.equal((await createClientAccount(db, admin, body, 'retry')).account.id, saved.account.id);
    await assert.rejects(() => createClientAccount(db, admin, { ...body, priceTier: 2 }, 'test'));
  } finally {
    db.close();
  }
});
