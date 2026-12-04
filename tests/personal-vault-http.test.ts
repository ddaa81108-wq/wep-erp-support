import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { request as httpRequest } from 'node:http';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { hashPassword } from '../src/server/security/password.ts';
import { beginMfa, confirmMfa, totp } from '../src/server/security/mfa.ts';
import { collectionFixture } from './helpers/collectionFixture.ts';
import { reconcileFinancials } from '../src/server/domain/financialReconciliation.ts';

test('private HTTP enforces owner + CSRF + separate password, replays lost responses and leaves ERP finance untouched', async () => {
  const { db, admin, collector } = collectionFixture();
  db.prepare('UPDATE users SET is_owner=1,password_hash=? WHERE id=?').run(
    await hashPassword('SyntheticAccount123!'),
    admin.id,
  );
  const directory = mkdtempSync(join(tmpdir(), 'erp-private-http-'));
  const previousSecurityKey = process.env.ABDO_SECURITY_KEY_FILE;
  process.env.ABDO_SECURITY_KEY_FILE = join(directory, 'test-security-key');
  writeFileSync(process.env.ABDO_SECURITY_KEY_FILE, randomBytes(32).toString('hex'));
  const server = createApp(
    db,
    loadConfig({
      databasePath: ':memory:',
      personalVaultDirectory: directory,
      internetRequired: false,
      secureCookie: false,
      publicOrigin: '',
    }),
  );
  try {
    await listen(server, '127.0.0.1', 0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const session = createSession(db, admin.id, '1', 12),
      employee = createSession(db, collector.id, '1', 12),
      ownerHash = createHash('sha256').update(session.token).digest('hex');
    const enrollment = beginMfa(db, admin.id, admin.username, ownerHash);
    let accumulator = 0,
      bits = 0;
    const secret: number[] = [];
    for (const letter of enrollment.secret) {
      accumulator = (accumulator << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letter);
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        secret.push((accumulator >>> bits) & 255);
      }
    }
    const recoveryCodes = confirmMfa(
      db,
      admin.id,
      ownerHash,
      totp(Buffer.from(secret), Math.floor(Date.now() / 30_000)),
    )!;
    const otherSession = createSession(db, admin.id, '1', 12);
    const finance = () =>
      JSON.stringify(
        [
          'customers',
          'debt_transactions',
          'debt_assignments',
          'collection_submissions',
          'treasury_cash_entries',
          'financial_ledger_entries',
          'audit_log',
          'event_log',
        ].map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()),
      );
    const report = () =>
      JSON.stringify(
        Object.fromEntries(
          Object.entries(reconcileFinancials(db)).filter(
            ([key]) => !['checkedAt', 'snapshotStartedAt'].includes(key),
          ),
        ),
      );
    const before = finance(),
      reconciliation = report();
    let token = '';
    async function call(
      path: string,
      body?: Record<string, unknown>,
      current = session,
      extra: Record<string, string> = {},
      method = body ? 'POST' : 'GET',
    ) {
      return fetch(base + '/api/personal-vault/' + path, {
        method,
        headers: {
          Cookie: `abdo_session=${current.token}`,
          Origin: base,
          'Content-Type': 'application/json',
          'X-Client-Api-Version': '1',
          'X-CSRF-Token': current.csrfToken,
          'X-Personal-Vault-Token': token,
          ...extra,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    }
    assert.equal((await call('status', undefined, employee)).status, 403);
    assert.equal((await call('snapshot')).status, 423);
    const setup = {
      password: 'SyntheticPrivate123!',
      confirmPassword: 'SyntheticPrivate123!',
      accountPassword: 'SyntheticAccount123!',
      code: recoveryCodes[0],
    };
    assert.equal((await call('setup', setup, session, { 'X-CSRF-Token': 'wrong' })).status, 403);
    assert.equal((await call('setup', { ...setup, accountPassword: 'wrong' })).status, 403);
    assert.equal(
      (await call('setup', { ...setup, code: '' })).status,
      403,
      'existing account MFA is required once at setup',
    );
    const response = await call('setup', setup);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control')!, /no-store/);
    const opened = (await response.json()).data;
    token = opened.token;
    assert.ok(opened.recoveryKey);
    assert.equal((await call('snapshot', undefined, otherSession)).status, 423);
    assert.equal((await call('snapshot', undefined, employee)).status, 403);
    const input = {
      requestId: randomUUID(),
      reason: 'Private HTTP expense',
      egp: '100.25',
      rate: '10',
      occurredAt: '2026-10-01T11:00:00+02:00',
    };
    const created = await call('entries', input);
    assert.equal(created.status, 200);
    const entry = (await created.json()).data;
    // Drop the response locally and retry the identical request. Exactly one stored expense.
    assert.equal((await call('entries', input)).status, 200);
    const snapshot = (await (await call('snapshot')).json()).data;
    assert.equal(snapshot.entries.length, 1);
    assert.equal(snapshot.totalEgpMinor, 10025);
    assert.equal(snapshot.totalLydMinor, 10025);
    assert.equal(
      (
        await call(
          `entries/${entry.id}`,
          { ...input, requestId: randomUUID(), expectedVersion: 0 },
          session,
          {},
          'PATCH',
        )
      ).status,
      409,
    );
    assert.equal(finance(), before);
    assert.equal(report(), reconciliation);
    const partial = httpRequest(base + '/api/personal-vault/entries', {
      method: 'POST',
      headers: {
        Cookie: `abdo_session=${session.token}`,
        Origin: base,
        'Content-Type': 'application/json',
        'X-Client-Api-Version': '1',
        'X-CSRF-Token': session.csrfToken,
        'X-Personal-Vault-Token': token,
      },
    });
    const partialResponse = new Promise<number>((resolve) =>
      partial.on('response', (response) => {
        response.resume();
        resolve(response.statusCode!);
      }),
    );
    partial.write('{');
    assert.equal((await call('lock', {})).status, 200);
    partial.end(JSON.stringify({ ...input, requestId: randomUUID() }).slice(1));
    assert.equal(
      await partialResponse,
      423,
      'a request still uploading when locked must not encrypt with a wiped key',
    );
    assert.equal((await call('snapshot')).status, 423);
    const unlocked = await call('unlock', { password: setup.password });
    assert.equal(unlocked.status, 200);
    token = (await unlocked.json()).data.token;
    assert.equal((await call('snapshot')).status, 200);
    const change = { currentPassword: setup.password, password: 'Short123', confirmPassword: 'Short123' };
    assert.equal((await call('change-password', change, employee)).status, 403);
    assert.equal((await call('change-password', change, session, { 'X-CSRF-Token': 'wrong' })).status, 403);
    assert.equal((await call('change-password', { ...change, confirmPassword: 'different' })).status, 400);
    assert.equal(
      (
        await call('change-password', {
          ...change,
          password: 'SyntheticAccount123!',
          confirmPassword: 'SyntheticAccount123!',
        })
      ).status,
      400,
    );
    assert.equal((await call('change-password', change)).status, 200);
    assert.equal((await call('snapshot')).status, 423);
    const reopened = await call('unlock', { password: 'Short123' });
    assert.equal(reopened.status, 200);
    token = (await reopened.json()).data.token;
    assert.equal((await (await call('snapshot')).json()).data.totalEgpMinor, snapshot.totalEgpMinor);
    // Quick entry keeps only a session-bound create capability after read locking.
    assert.equal((await (await call('quick-status')).json()).data.ready, true);
    assert.equal((await (await call('quick-status', undefined, otherSession)).json()).data.ready, false);
    assert.equal((await call('quick-entry', input, employee)).status, 403);
    assert.equal((await call('quick-entry', input, session, { 'X-CSRF-Token': 'wrong' })).status, 403);
    await call('lock', {});
    assert.equal((await call('snapshot')).status, 423);
    assert.equal((await call('documents')).status, 423);
    assert.equal((await call(`entries/${entry.id}`, input, session, {}, 'PATCH')).status, 423);
    const quickInput = { ...input, requestId: randomUUID(), egp: '10' };
    assert.equal((await call('quick-entry', quickInput, otherSession)).status, 423);
    const attempts = await Promise.all(Array.from({ length: 20 }, () => call('quick-entry', quickInput)));
    for (const attempt of attempts) {
      assert.ok([200, 409].includes(attempt.status));
      const payload = await attempt.json();
      if (attempt.status === 200)
        assert.deepEqual(Object.keys(payload.data).sort(), ['backupReady', 'id', 'version']);
      else assert.equal(payload.error.code, 'PRIVATE_BUSY');
    }
    assert.equal((await call('quick-entry', quickInput)).status, 200);
    assert.equal((await call('quick-entry', { ...quickInput, egp: '11' })).status, 409);
    assert.equal((await call('snapshot')).status, 423);
    token = (await (await call('unlock', { password: 'Short123' })).json()).data.token;
    const afterQuick = (await (await call('snapshot')).json()).data;
    assert.equal(afterQuick.entries.length, snapshot.entries.length + 1);
    assert.equal(afterQuick.totalEgpMinor, snapshot.totalEgpMinor + 1000);
    assert.equal(afterQuick.totalLydMinor, snapshot.totalLydMinor + 1000);
    db.prepare('UPDATE users SET is_owner=0 WHERE id=?').run(admin.id);
    assert.equal((await call('snapshot')).status, 403);
    assert.equal(finance(), before);
  } finally {
    server.closeRealtimeConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    db.close();
    if (previousSecurityKey === undefined) delete process.env.ABDO_SECURITY_KEY_FILE;
    else process.env.ABDO_SECURITY_KEY_FILE = previousSecurityKey;
    rmSync(directory, { recursive: true, force: true });
  }
});
