import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { collectionFixture } from './helpers/collectionFixture.ts';
import {
  clientMeasurements,
  clearClientMeasurements,
  recordRoundTrip,
} from '../src/client/diagnostics/clientMeasurements.ts';

test('system status is owner only, reports unknown checks honestly, accepts bounded release labels and leaves financial rows untouched', async () => {
  const { db, admin, collector } = collectionFixture();
  const before = JSON.stringify(db.prepare('SELECT * FROM debt_transactions ORDER BY id').all());
  const server = createApp(
    db,
    loadConfig({ databasePath: ':memory:', internetRequired: false, secureCookie: false }),
  );
  try {
    await listen(server, '127.0.0.1', 0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const adminSession = createSession(db, admin.id, '1', 12),
      employeeSession = createSession(db, collector.id, '1', 12);
    const call = (path: string, token = adminSession.token, build = 'web:1234567') =>
      fetch(base + path, {
        headers: { Cookie: 'abdo_session=' + token, 'X-Client-Build': build, 'X-Client-Api-Version': '1' },
      });
    assert.equal((await call('/api/operations/system-status')).status, 403);
    assert.equal((await call('/api/operations/system-status', employeeSession.token)).status, 403);
    db.prepare('UPDATE users SET is_owner=1 WHERE id=?').run(admin.id);
    await call('/api/me', employeeSession.token, 'android:1.0.0+28');
    const response = await call('/api/operations/system-status');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control')!, /no-store/);
    const snapshot = (await response.json()).data;
    assert.equal(snapshot.reconciliation, null);
    assert.equal(snapshot.restore, null);
    assert.equal(snapshot.backup.filePresent, false);
    assert.equal(
      snapshot.clients.find((client: { userId: string }) => client.userId === collector.id).release.version,
      '1.0.0+28',
    );
    const text = JSON.stringify(snapshot);
    for (const secret of [
      adminSession.token,
      employeeSession.token,
      'token_hash',
      'csrfHash',
      'password_hash',
    ])
      assert.ok(!text.includes(secret));
    assert.equal(JSON.stringify(db.prepare('SELECT * FROM debt_transactions ORDER BY id').all()), before);
  } finally {
    server.closeRealtimeConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});

test('passive device measurements keep only 200 recent successful samples and can be cleared across sessions', () => {
  clearClientMeasurements();
  for (let i = 0; i < 300; i++) recordRoundTrip(100, 'total;dur=20.50, app;dur=10', i % 2 === 0);
  assert.deepEqual(clientMeasurements(), { count: 200, roundTripP95: 100, serverP95: 21, writeP95: 100 });
  clearClientMeasurements();
  assert.equal(clientMeasurements().count, 0);
});
