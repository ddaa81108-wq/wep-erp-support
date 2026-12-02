import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { purchaseContinuousFixture } from './helpers/purchaseContinuousFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { reconcileFinancials } from '../src/server/domain/financialReconciliation.ts';

test('continuous HTTP preserves CSRF/permissions, rejects manual rollover and stale concurrent writes, and replays lost responses', async () => {
  const { db, actor, read, input } = purchaseContinuousFixture();
  const server = createApp(
    db,
    loadConfig({
      databasePath: ':memory:',
      publicOrigin: '',
      secureCookie: false,
      internetRequired: false,
      purchaseContinuous: true,
    }),
  );
  try {
    await listen(server, '127.0.0.1', 0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const health = await (await fetch(base + '/api/health')).json();
    assert.equal(health.data.purchaseRegisterMode, 'continuous');
    const admin = createSession(db, actor.id, '1', 12),
      at = new Date().toISOString();
    db.prepare(
      `INSERT INTO users(id,username,display_name,password_hash,role,organization_id,home_branch_id,created_at,updated_at)
      VALUES('purchase-worker','purchase-worker','Worker','test','employee',?,?,?,?)`,
    ).run(actor.organizationId, actor.homeBranchId, at, at);
    for (const permission of ['purchases.read', 'purchases.write'])
      db.prepare('INSERT INTO user_permissions(user_id,permission,allowed,updated_at) VALUES(?,?,1,?)').run(
        'purchase-worker',
        permission,
        at,
      );
    const worker = createSession(db, 'purchase-worker', '1', 12);
    const call = (
      path: string,
      body?: unknown,
      session = admin,
      method = body ? 'POST' : 'GET',
      csrf = session.csrfToken,
    ) =>
      fetch(base + '/api/purchases/' + path, {
        method,
        headers: {
          Cookie: `abdo_session=${session.token}`,
          Origin: base,
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf,
          'X-Client-Api-Version': '1',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    const initial = await (await call('al_bayan')).json();
    assert.ok(initial.data.continuous);
    assert.equal(initial.data.continuous.periods.all.count, 2);
    const body = input(1000000, 999999, 0);
    assert.equal((await call('al_bayan', body, admin, 'POST', 'wrong')).status, 403);
    assert.equal(
      (await call('al_bayan/finalize', { requestId: randomUUID(), expectedDayVersion: read().day.version }))
        .status,
      410,
    );
    const rival = { ...body, requestId: randomUUID() };
    const competing = await Promise.all([call('al_bayan', body), call('al_bayan', rival)]);
    assert.deepEqual(competing.map((reply) => reply.status).sort(), [201, 409]);
    const winnerIndex = competing.findIndex((reply) => reply.status === 201);
    assert.equal((await call('al_bayan', winnerIndex === 0 ? body : rival)).status, 201);
    assert.equal(winnerIndex >= 0, true);
    assert.equal(read().continuous!.periods.all.count, 3);
    const old = read().entries[0];
    const edit = {
      ...input(400, 20, 10, 'vodafone_cash'),
      expectedVersion: old.version,
      expectedDayVersion: old.dayVersion,
      exchangeRate: '2',
    };
    assert.equal((await call(`al_bayan/entries/${old.id}`, edit, worker, 'PATCH')).status, 403);
    assert.equal((await call(`al_bayan/entries/${old.id}`, edit, admin, 'PATCH')).status, 200);
    const payment = input(0, 100, 0);
    assert.equal((await call('al_bayan', payment, worker)).status, 201);
    const repeated = {
      ...payment,
      requestId: randomUUID(),
      expectedDayVersion: read().day.version,
      checkDuplicate: true,
    };
    assert.equal((await call('al_bayan', repeated, worker)).status, 409);
    assert.equal((await call('al_bayan', { ...repeated, allowDuplicate: true }, worker)).status, 201);
    assert.equal(read().registerTotals.remainingUnits, 1181);
    assert.equal(reconcileFinancials(db).status, 'matched');
  } finally {
    server.closeRealtimeConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
