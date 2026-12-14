import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PersonalVaultStore } from '../src/server/personalVault/store.ts';
import { PersonalVaultAccess, PRIVATE_IDLE_MS } from '../src/server/personalVault/access.ts';
import {
  decimalUnits,
  personalConversion,
  safeAmount,
  personalMonth,
} from '../src/server/personalVault/money.ts';
import {
  privateEntries,
  savePrivateExpense,
  deletePrivateExpense,
  monthComparison,
  sealJson,
} from '../src/server/personalVault/ledger.ts';
import {
  uploadPrivateDocument,
  downloadPrivateDocument,
  privateDocuments,
} from '../src/server/personalVault/documents.ts';
import { sealPrivate, openPrivate } from '../src/server/personalVault/crypto.ts';
import { collectionFixture } from './helpers/collectionFixture.ts';

test('personal integer conversion rounds once, rejects unsafe values and respects Libya month boundaries', () => {
  assert.equal(decimalUnits('١٢٫٣٤', 2, 'x'), 1234);
  assert.equal(personalConversion(1, 20_000_000), 1); // 0.0005 LYD -> 0.001
  assert.equal(personalConversion(1, 21_000_000), 0);
  assert.equal(personalConversion(10000, 10_000_000), 10000);
  for (const value of ['1.001', '-1', '0', '1e9', 'Infinity'])
    assert.throws(() => decimalUnits(value, 2, 'x'));
  assert.throws(() => personalConversion(Number.MAX_SAFE_INTEGER, 1));
  assert.throws(() => safeAmount(BigInt(Number.MAX_SAFE_INTEGER) + 1n));
  assert.equal(personalMonth('2026-10-31T22:00:00Z'), '2026-11');
  const key = randomBytes(32),
    sealed = sealPrivate(Buffer.from('private'), key, 'owner:a');
  assert.throws(() => openPrivate(sealed, key, 'owner:b'));
  sealed[sealed.length - 1] ^= 1;
  assert.throws(() => openPrivate(sealed, key, 'owner:a'));
});

test('private writes replay once, edit versioned cumulative totals, encrypted attachments and recoverable backup', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'erp-private-')),
    store = new PersonalVaultStore(directory);
  const context = { scope: 'test-owner', key: randomBytes(32) };
  store.db.prepare('INSERT INTO vault_owners VALUES(?,?,?)').run(context.scope, 'test', 'test');
  const input = (egp: string, rate: string, occurredAt = '2026-09-01T10:00:00+02:00') => ({
    requestId: randomUUID(),
    reason: 'سبب خاص لا يظهر في القاعدة',
    egp,
    rate,
    occurredAt,
  });
  try {
    const one = input('100', '10'),
      first = await savePrivateExpense(store, context, one);
    assert.deepEqual(await savePrivateExpense(store, context, one), first);
    await assert.rejects(savePrivateExpense(store, context, { ...one, egp: '101' }), {
      code: 'PRIVATE_REQUEST_REUSED',
    });
    const second = await savePrivateExpense(store, context, input('50', '5', '2026-11-01T12:00:00+02:00'));
    let entries = privateEntries(store, context);
    assert.equal(entries.length, 2);
    assert.equal(entries[1].runningEgpMinor, 15000);
    assert.equal(entries[1].runningLydMinor, 20000);
    const months = monthComparison(entries, new Date('2026-12-01T00:00:00+02:00'));
    assert.deepEqual(
      months.map((row) => [row.month, row.egpMinor, row.closingEgpMinor]),
      [
        ['2026-09', 10000, 10000],
        ['2026-10', 0, 10000],
        ['2026-11', 5000, 15000],
      ],
    );
    assert.equal(months[1].differenceEgpMinor, -10000);
    await assert.rejects(
      savePrivateExpense(store, context, { ...input('200', '10'), expectedVersion: 0 }, first.id),
      { code: 'PRIVATE_VERSION_CONFLICT' },
    );
    await savePrivateExpense(store, context, { ...input('200', '10'), expectedVersion: 1 }, first.id);
    entries = privateEntries(store, context);
    assert.equal(entries[1].runningEgpMinor, 25000);
    assert.equal(entries[1].runningLydMinor, 30000);
    const fileInput = {
      requestId: randomUUID(),
      name: 'private-note.txt',
      entryId: first.id,
      base64: Buffer.from('private attachment text').toString('base64'),
    };
    const file = await uploadPrivateDocument(store, context, fileInput);
    assert.deepEqual(await uploadPrivateDocument(store, context, fileInput), file);
    assert.equal(privateDocuments(store, context).length, 1);
    assert.equal(
      downloadPrivateDocument(store, context, file.id).bytes.toString(),
      'private attachment text',
    );
    assert.throws(() => downloadPrivateDocument(store, { ...context, scope: 'other' }, file.id), {
      code: 'NOT_FOUND',
    });
    await assert.rejects(
      uploadPrivateDocument(store, context, { ...fileInput, requestId: randomUUID(), name: 'bad.png' }),
      { code: 'PRIVATE_FILE_INVALID' },
    );
    await assert.rejects(
      uploadPrivateDocument(store, context, { ...fileInput, requestId: randomUUID(), entryId: randomUUID() }),
      { code: 'NOT_FOUND' },
    );
    assert.ok(store.backupReady);
    const copy = new DatabaseSync(join(directory, 'backups', 'personal-vault.sqlite'));
    assert.equal(copy.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
    assert.equal(copy.prepare('SELECT COUNT(*) n FROM vault_entries').get()!.n, 2);
    copy.close();
    const raw = readFileSync(join(directory, 'backups', 'personal-vault.sqlite'));
    for (const secret of [one.reason, fileInput.name, 'private attachment text'])
      assert.equal(raw.includes(Buffer.from(secret)), false);
    await deletePrivateExpense(store, context, second.id, { requestId: randomUUID(), expectedVersion: 1 });
    assert.equal(privateEntries(store, context).at(-1)!.runningEgpMinor, 20000);
  } finally {
    context.key.fill(0);
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('same-minute expenses keep insertion order and their running totals across reloads', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'erp-private-order-')),
    store = new PersonalVaultStore(directory);
  const context = { scope: 'order-owner', key: randomBytes(32) };
  try {
    store.db.prepare('INSERT INTO vault_owners VALUES(?,?,?)').run(context.scope, 'test', 'test');
    const ids = ['ffffffff-ffff-ffff-ffff-ffffffffffff', '00000000-0000-0000-0000-000000000000'];
    for (const [index, id] of ids.entries())
      store.db
        .prepare('INSERT INTO vault_entries(id,scope,occurred_at,version,payload) VALUES(?,?,?,1,?)')
        .run(
          id,
          context.scope,
          '2026-11-01T10:00:00Z',
          sealJson(
            { reason: `entry-${index}`, egpMinor: 100, lydMinor: 10, rateMicros: 10_000_000 },
            context,
            'entry:' + id,
          ),
        );
    const entries = privateEntries(store, context);
    assert.deepEqual(
      entries.map((entry) => entry.id),
      ids,
    );
    assert.deepEqual(
      entries.map((entry) => entry.runningEgpMinor),
      [100, 200],
    );
  } finally {
    context.key.fill(0);
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('failed private backup keeps confirmed data and stays visibly stale after restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'erp-private-backup-'));
  let store = new PersonalVaultStore(directory);
  try {
    await store.write(() =>
      store.db.prepare('INSERT INTO vault_owners VALUES(?,?,?)').run('scope', 'first', 'recovery'),
    );
    assert.ok(store.backupReady);
    renameSync(join(directory, 'backups'), join(directory, 'old-backups'));
    writeFileSync(join(directory, 'backups'), 'temporary test blocker');
    await store.write(() =>
      store.db
        .prepare('UPDATE vault_owners SET password_box=? WHERE scope=?')
        .run('confirmed-second', 'scope'),
    );
    assert.equal(store.backupReady, false);
    assert.equal(
      store.db.prepare('SELECT password_box FROM vault_owners').get()!.password_box,
      'confirmed-second',
    );
    rmSync(join(directory, 'backups'));
    renameSync(join(directory, 'old-backups'), join(directory, 'backups'));
    store.close();
    store = new PersonalVaultStore(directory);
    assert.equal(store.backupReady, false, 'existing but older backup must not look current after restart');
    await store.write(() => undefined);
    assert.ok(store.backupReady);
    store.close();
    store = new PersonalVaultStore(directory);
    assert.ok(store.backupReady);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('owner password grants lock by session, idle, absolute time, recovery, rate limit and restart', async () => {
  const { db, admin, collector } = collectionFixture();
  admin.isOwner = true;
  const directory = mkdtempSync(join(tmpdir(), 'erp-private-access-')),
    store = new PersonalVaultStore(directory);
  let now = Date.now();
  const access = new PersonalVaultAccess(store, () => now);
  try {
    assert.throws(() => access.owner(collector), { code: 'PERMISSION_DENIED' });
    assert.throws(() => access.owner({ ...admin, isOwner: false }), { code: 'PERMISSION_DENIED' });
    const created = await access.check(admin, () => access.setup(admin, 'SyntheticPrivate123!'));
    const grant = access.require(admin, created.token),
      key = grant.key;
    assert.throws(() => access.require({ ...admin, sessionTokenHash: 'another-session' }, created.token), {
      code: 'PRIVATE_LOCKED',
    });
    now += PRIVATE_IDLE_MS;
    assert.throws(() => access.require(admin, created.token), { code: 'PRIVATE_LOCKED' });
    assert.ok(key.every((byte) => byte === 0));
    let current = await access.unlock(admin, 'SyntheticPrivate123!');
    for (let i = 0; i < 29; i++) {
      now += 60_000;
      access.require(admin, current.token);
    }
    now += 60_000;
    assert.throws(() => access.require(admin, current.token), { code: 'PRIVATE_LOCKED' });
    current = await access.unlock(admin, 'SyntheticPrivate123!');
    const recovered = await access.recover(admin, created.recoveryKey, 'ReplacementPrivate123!');
    assert.throws(() => access.require(admin, current.token), { code: 'PRIVATE_LOCKED' });
    await assert.rejects(access.unlock(admin, 'SyntheticPrivate123!'), { code: 'PRIVATE_UNLOCK_FAILED' });
    assert.ok(access.require(admin, recovered.token));
    access.close();
    assert.throws(() => access.require(admin, recovered.token), { code: 'PRIVATE_LOCKED' });
    for (let i = 0; i < 4; i++)
      await assert.rejects(
        access.check(admin, () => access.unlock(admin, 'wrong')),
        { code: 'PRIVATE_UNLOCK_FAILED' },
      );
    await assert.rejects(
      access.check(admin, () => access.unlock(admin, 'ReplacementPrivate123!')),
      { code: 'PRIVATE_RATE_LIMITED' },
    );
  } finally {
    access.close();
    store.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('existing encrypted vault can reopen for its owner session after a restart and rejects revoked access', async () => {
  const { db, admin, collector } = collectionFixture();
  admin.isOwner = true;
  const directory = mkdtempSync(join(tmpdir(), 'erp-personal-owner-session-'));
  const store = new PersonalVaultStore(directory);
  const wrappingKey = randomBytes(32);
  let valid = true;
  let now = Date.now();
  const makeAccess = () => new PersonalVaultAccess(store, () => now, () => valid);
  let access = makeAccess();
  try {
    const original = await access.setup(admin, 'SyntheticPrivate123!');
    assert.equal(access.hasSessionAccess(admin), false);
    assert.throws(() => access.openSession(admin, wrappingKey), { code: 'PRIVATE_SESSION_SETUP' });
    const originalKey = Buffer.from(access.require(admin, original.token).key);
    await access.enableSessionAccess(admin, original.token, wrappingKey);
    access.close();
    access = makeAccess();
    assert.throws(() => access.openSession(collector, wrappingKey), { code: 'PERMISSION_DENIED' });
    assert.throws(() => access.openSession(admin, Buffer.alloc(32)), { code: 'PRIVATE_SESSION_SETUP' });
    const session = access.openSession(admin, wrappingKey);
    now += 31 * 60_000;
    assert.deepEqual(access.require(admin, session.token).key, originalKey);
    valid = false;
    assert.throws(() => access.require(admin, session.token), { code: 'PRIVATE_LOCKED' });
    originalKey.fill(0);
  } finally {
    access.close();
    wrappingKey.fill(0);
    store.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
