import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { createClientAccount } from '../src/server/vodafone/createAccount.ts';
import { revealInitialCredential } from '../src/server/vodafone/initialCredential.ts';
import { decideAccount } from '../src/server/vodafone/accounts.ts';
import { createCustomer } from '../src/server/domain/customers.ts';
import { openDatabase } from '../src/server/db/database.ts';
test('initial password encrypted at rest, admin-only, cleared atomically and never recreated by retry', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    const card = String(
      (
        createCustomer(
          db,
          admin,
          { name: 'عميل مؤقت', openingBalance: 0, requestId: 'initial-card-01' },
          'test',
        ).body.customer as { id: string }
      ).id,
    );
    const input = {
      requestId: 'initial-account-01',
      username: 'temp111',
      customerId: card,
      displayName: 'عميل مؤقت',
      temporaryPassword: 'SyntheticTemp123!',
    };
    const result = await createClientAccount(db, admin, input, 'test'),
      id = String(result.account.id);
    const encrypted = db.prepare('SELECT secret FROM vf_initial_credentials WHERE user_id=?').get(id)!
      .secret as Uint8Array;
    assert.equal(Buffer.from(encrypted).includes(Buffer.from(input.temporaryPassword)), false);
    assert.equal(revealInitialCredential(db, admin, id, 'test').temporaryPassword, input.temporaryPassword);
    assert.throws(() => revealInitialCredential(db, clients[0], id, 'test'));
    assert.throws(() => revealInitialCredential(db, { ...admin, organizationId: 'other' }, id, 'test'));
    db.prepare('UPDATE users SET password_hash=?,must_change_password=0 WHERE id=?').run(
      'test-replacement-hash',
      id,
    );
    assert.equal(db.prepare('SELECT 1 FROM vf_initial_credentials WHERE user_id=?').get(id), undefined);
    assert.throws(() => revealInitialCredential(db, admin, id, 'test'));
    await createClientAccount(db, admin, input, 'retry');
    assert.equal(db.prepare('SELECT 1 FROM vf_initial_credentials WHERE user_id=?').get(id), undefined);
    assert.equal(
      JSON.stringify(db.prepare('SELECT details_json FROM audit_log').all()).includes(
        input.temporaryPassword,
      ),
      false,
    );
  } finally {
    db.close();
  }
});
test('initial credential survives database reopen encrypted and is destroyed when account disabled', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'vf-initial-')),
    path = join(folder, 'test.sqlite');
  let db;
  try {
    const f = await vodafoneFixture(path);
    db = f.db;
    const card = String(
      (
        createCustomer(
          db,
          f.admin,
          { name: 'عميل حفظ', openingBalance: 0, requestId: 'initial-disk-card' },
          'test',
        ).body.customer as { id: string }
      ).id,
    );
    const made = await createClientAccount(
      db,
      f.admin,
      {
        requestId: 'initial-disk-create',
        username: 'disk111',
        customerId: card,
        displayName: 'عميل حفظ',
        temporaryPassword: 'SyntheticTemp123!',
      },
      'test',
    );
    const id = String(made.account.id);
    db.close();
    db = openDatabase(path);
    assert.equal(revealInitialCredential(db, f.admin, id, 'test').temporaryPassword, 'SyntheticTemp123!');
    decideAccount(db, f.admin, id, { action: 'disable', expectedVersion: 1 }, 'test');
    assert.equal(db.prepare('SELECT 1 FROM vf_initial_credentials WHERE user_id=?').get(id), undefined);
  } finally {
    db?.close();
    assert.ok(resolve(folder).startsWith(resolve(tmpdir())+sep+'vf-initial-'));
    rmSync(folder, { recursive: true, force: true });
  }
});
