import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PersonalVaultStore } from '../src/server/personalVault/store.ts';
import { PersonalVaultAccess, privatePassword } from '../src/server/personalVault/access.ts';
import {
  expenseValues,
  privateEntries,
  savePrivateExpense,
  monthComparison,
} from '../src/server/personalVault/ledger.ts';
import { uploadPrivateDocument, downloadPrivateDocument } from '../src/server/personalVault/documents.ts';
import { collectionFixture } from './helpers/collectionFixture.ts';

const expense = {
  requestId: randomUUID(),
  reason: 'مصروف اختباري',
  occurredAt: '2026-10-01T10:00:00+02:00',
  rate: '5.225',
  lyd: '100',
};
test('private LYD inputs multiply once, preserve their original amount and coexist with existing EGP entries', async () => {
  assert.equal(expenseValues(expense).egpMinor, 52250);
  assert.equal(expenseValues({ ...expense, lyd: '٠٫٠٠١', rate: '5' }).egpMinor, 1);
  assert.throws(() => expenseValues({ ...expense, lyd: '0.001', rate: '1' }), {
    code: 'PRIVATE_VALUE_INVALID',
  });
  assert.throws(() => expenseValues({ ...expense, egp: '10' }), { code: 'PRIVATE_CURRENCY_INVALID' });
  assert.throws(() => expenseValues({ ...expense, lyd: '-1' }));
  assert.throws(() => expenseValues({ ...expense, lyd: '100000000000', rate: '100000' }));
  const directory = mkdtempSync(join(tmpdir(), 'private-currency-'));
  const { db, admin } = collectionFixture();
  admin.isOwner = true;
  const store = new PersonalVaultStore(directory),
    access = new PersonalVaultAccess(store);
  try {
    const opened = await access.setup(admin, 'Private123'),
      grant = access.require(admin, opened.token);
    await savePrivateExpense(store, grant, {
      ...expense,
      requestId: randomUUID(),
      lyd: undefined,
      egp: '100',
    });
    const old = privateEntries(store, grant)[0];
    const saved = await savePrivateExpense(store, grant, expense);
    assert.deepEqual(await savePrivateExpense(store, grant, expense), saved);
    let rows = privateEntries(store, grant);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], old);
    assert.equal(rows[1].lydMinor, 100000);
    assert.equal(rows[1].runningEgpMinor, 62250);
    assert.equal(rows[1].sourceCurrency, 'LYD');
    await savePrivateExpense(
      store,
      grant,
      { ...expense, requestId: randomUUID(), expectedVersion: 1, reason: 'تعديل السبب فقط' },
      saved.id,
    );
    rows = privateEntries(store, grant);
    assert.equal(rows[1].egpMinor, 52250);
    assert.equal(rows[1].lydMinor, 100000);
    assert.equal(monthComparison(rows, new Date('2026-11-01T10:00:00Z'))[0].egpMinor, 62250);
    assert.ok(store.backupReady);
  } finally {
    access.close();
    store.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('private password change preserves encrypted entries, documents and recovery, revokes grants and survives restart', async () => {
  const { db, admin } = collectionFixture();
  admin.isOwner = true;
  const directory = mkdtempSync(join(tmpdir(), 'private-password-'));
  let store = new PersonalVaultStore(directory),
    access = new PersonalVaultAccess(store);
  try {
    for (const value of ['a123456', '12345678', 'abcdefgh']) assert.throws(() => privatePassword(value));
    const opened = await access.setup(admin, 'SyntheticPrivate123!'),
      grant = access.require(admin, opened.token);
    await savePrivateExpense(store, grant, expense);
    const document = await uploadPrivateDocument(store, grant, {
      requestId: randomUUID(),
      name: 'sample.txt',
      base64: Buffer.from('Synthetic private document').toString('base64'),
    });
    const before = privateEntries(store, grant);
    const other = { ...admin, sessionTokenHash: 'another-session' };
    const second = await access.unlock(other, 'SyntheticPrivate123!');
    await assert.rejects(
      access.check(admin, () => access.changePassword(admin, opened.token, 'wrong', 'Short123')),
      { code: 'PRIVATE_UNLOCK_FAILED' },
    );
    const result = await access.check(admin, () =>
      access.changePassword(admin, opened.token, 'SyntheticPrivate123!', 'Short123'),
    );
    assert.ok(result.changed);
    assert.ok(result.backupReady);
    assert.throws(() => access.require(admin, opened.token), { code: 'PRIVATE_LOCKED' });
    assert.throws(() => access.require(other, second.token), { code: 'PRIVATE_LOCKED' });
    assert.ok(grant.key.every((byte) => byte === 0));
    access.close();
    store.close();
    store = new PersonalVaultStore(directory);
    access = new PersonalVaultAccess(store);
    await assert.rejects(access.unlock(admin, 'SyntheticPrivate123!'), { code: 'PRIVATE_UNLOCK_FAILED' });
    const next = await access.unlock(admin, 'Short123'),
      context = access.require(admin, next.token);
    assert.deepEqual(privateEntries(store, context), before);
    assert.equal(
      downloadPrivateDocument(store, context, document.id).bytes.toString(),
      'Synthetic private document',
    );
    const recovered = await access.recover(admin, opened.recoveryKey, 'Recover123');
    assert.deepEqual(privateEntries(store, access.require(admin, recovered.token)), before);
  } finally {
    access.close();
    store.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
