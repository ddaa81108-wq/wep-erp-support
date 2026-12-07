import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openSchemaFixture } from './helpers/schemaFixture.ts';
import { fixtureAdmin } from './helpers/financialFixture.ts';
import { applyMigrations } from '../src/server/db/database.ts';
import { createCustomer } from '../src/server/domain/customers.ts';
import { vodafoneFixture, testProof } from './helpers/vodafoneFixture.ts';
import { submitRequest, decideRequest } from '../src/server/vodafone/commands.ts';
import { proofImage } from '../src/server/vodafone/proofs.ts';
test('schema 61 -> current Vodafone schema preserves all financial rows and defaults existing users to staff', () => {
  const db = openSchemaFixture(':memory:', 61);
  try {
    const admin = fixtureAdmin(db);
    createCustomer(
      db,
      admin,
      { name: 'Historical untouched account', openingBalance: 1234567, requestId: 'vf-schema-customer' },
      'test',
    );
    const before = ['customers', 'customer_cycles', 'debt_transactions', 'treasury_cash_entries'].map((t) =>
      JSON.stringify(db.prepare('SELECT * FROM ' + t).all()),
    );
    applyMigrations(db);
    assert.deepEqual(
      ['customers', 'customer_cycles', 'debt_transactions', 'treasury_cash_entries'].map((t) =>
        JSON.stringify(db.prepare('SELECT * FROM ' + t).all()),
      ),
      before,
    );
    assert.equal(
      db.prepare('SELECT account_type FROM users WHERE id=?').get(admin.id)!.account_type,
      'staff',
    );
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
  } finally {
    db.close();
  }
});
test('VF invalid phones, values, evidence and stale decisions fail without a financial change', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    for (const amountLyd of [0, -1, 1.5, '1.2', Number.MAX_SAFE_INTEGER, Infinity, NaN])
      assert.throws(() =>
        submitRequest(
          db,
          clients[0],
          { kind: 'payment', requestId: 'invalid-amount-' + String(amountLyd), amountLyd },
          'test',
        ),
      );
    for (const phone of ['123', '0101234567', '01912345678', '<script>', '00201012345678'])
      assert.throws(() =>
        submitRequest(
          db,
          clients[0],
          {
            kind: 'transfer',
            requestId: 'invalid-phone-' + phone.replace(/\W/g, ''),
            amountLyd: 1,
            phone,
            rateVersion: 1,
          },
          'test',
        ),
      );
    for (const proof of [
      '',
      Buffer.from('<svg onload="alert(1)"></svg>').toString('base64'),
      'AAAA',
      'data:image/png;base64,' + testProof,
    ])
      assert.throws(() => proofImage(proof));
    const r = submitRequest(
      db,
      clients[0],
      {
        kind: 'transfer',
        requestId: 'valid-transfer-stale-version',
        amountLyd: 1000000,
        phone: '01012345678',
        rateVersion: 1,
      },
      'test',
    ).item;
    assert.equal(r.egpUnits, 5225000);
    for (const input of [
      { action: 'complete', proof: testProof, expectedVersion: 1 },
      {
        action: 'complete',
        proof: testProof,
        senderPhone: '1234',
        confirmExecution: true,
        expectedVersion: 2,
      },
      { action: 'cancel', expectedVersion: 1, reason: '' },
    ])
      assert.throws(() =>
        decideRequest(db, admin, r.id, { requestId: 'invalid-decision', ...input }, 'test'),
      );
    assert.equal(
      db
        .prepare(
          'SELECT current_balance_units n FROM customers WHERE id=(SELECT customer_id FROM vf_accounts WHERE user_id=?)',
        )
        .get(clients[0].id)!.n,
      -100,
    );
  } finally {
    db.close();
  }
});
