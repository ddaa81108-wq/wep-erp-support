import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PersonalVaultStore } from '../src/server/personalVault/store.ts';
import { PersonalVaultAccess, personalScope, PRIVATE_IDLE_MS } from '../src/server/personalVault/access.ts';
import { privateEntries, savePrivateExpense } from '../src/server/personalVault/ledger.ts';
import { collectionFixture } from './helpers/collectionFixture.ts';

test('quick expense is session-bound create-only access; private read locks, replay, revocation and encryption remain intact', async () => {
  const { db, admin, collector } = collectionFixture();
  admin.isOwner = true;
  const directory = mkdtempSync(join(tmpdir(), 'erp-quick-'));
  const store = new PersonalVaultStore(directory);
  let now = Date.now(),
    valid = true;
  const access = new PersonalVaultAccess(
    store,
    () => now,
    () => valid,
  );
  const scope = personalScope(admin);
  try {
    assert.equal(access.quick.ready(admin, scope), false);
    assert.throws(() => access.quick.require(collector, scope), { code: 'PERMISSION_DENIED' });
    const opened = await access.setup(admin, 'SyntheticPrivate123!');
    const read = access.require(admin, opened.token);
    const quick = access.quick.require(admin, scope);
    assert.notEqual(quick.key, read.key);
    access.lock(opened.token);
    assert.ok(read.key.every((byte) => byte === 0));
    assert.throws(() => access.require(admin, opened.token), { code: 'PRIVATE_LOCKED' });
    now += PRIVATE_IDLE_MS + 1;
    const input = {
      requestId: randomUUID(),
      egp: '100',
      rate: '10',
      reason: 'Synthetic secret expense',
      occurredAt: '2026-12-04T12:00:00+02:00',
    };
    const first = await savePrivateExpense(store, access.quick.require(admin, scope), input);
    assert.deepEqual(await savePrivateExpense(store, quick, input), first);
    await assert.rejects(savePrivateExpense(store, quick, { ...input, egp: '101' }), {
      code: 'PRIVATE_REQUEST_REUSED',
    });
    assert.equal(privateEntries(store, quick).length, 1);
    assert.equal(privateEntries(store, quick)[0].egpMinor, 10000);
    assert.equal(privateEntries(store, quick)[0].lydMinor, 10000);
    assert.throws(() => access.quick.require({ ...admin, sessionTokenHash: 'other' }, scope), {
      code: 'PRIVATE_QUICK_LOCKED',
    });
    assert.throws(() => access.quick.require(admin, 'other-owner'), { code: 'PRIVATE_QUICK_LOCKED' });
    valid = false;
    assert.equal(access.quick.ready(admin, scope), false);
    assert.ok(quick.key.every((byte) => byte === 0));
    valid = true;
    const next = await access.unlock(admin, 'SyntheticPrivate123!');
    const nextQuick = access.quick.require(admin, scope);
    await access.changePassword(admin, next.token, 'SyntheticPrivate123!', 'Replacement123!');
    assert.equal(access.quick.ready(admin, scope), false);
    assert.ok(nextQuick.key.every((byte) => byte === 0));
    await access.unlock(admin, 'Replacement123!');
    now += 12 * 60 * 60_000;
    assert.equal(access.quick.ready(admin, scope), false);
    access.close();
    assert.equal(access.quick.ready(admin, scope), false);
  } finally {
    access.close();
    store.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
