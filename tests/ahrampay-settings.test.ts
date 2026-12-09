import test from 'node:test';
import assert from 'node:assert/strict';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import {
  loadAhramPay,
  providerSettings,
  saveProviderSettings,
  AHRAMPAY_PRODUCTION,
} from '../src/server/vodafone/ahrampay/config.ts';
import { submitRequest } from '../src/server/vodafone/commands.ts';
import { queueAhramPay } from '../src/server/vodafone/ahrampay/queue.ts';
test('provider token is owner-only, encrypted, not returned, organization isolated and locked during unsettled transfers', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  const owner = { ...admin, isOwner: true };
  try {
    assert.throws(() => saveProviderSettings(db, admin, { token: 'synthetic-secret' }, 'test'));
    assert.throws(() => saveProviderSettings(db, clients[0], { token: 'synthetic-secret' }, 'test'));
    assert.throws(() => providerSettings(db, clients[0]));
    assert.equal(loadAhramPay(db, admin.organizationId), null);
    assert.throws(() => saveProviderSettings(db, owner, { token: 'bad key' }, 'test'));
    saveProviderSettings(db, owner, { token: 'synthetic-secret' }, 'test');
    const row = db.prepare('SELECT secret FROM vf_provider_settings').get()!;
    assert.equal(Buffer.from(row.secret as Uint8Array).includes(Buffer.from('synthetic-secret')), false);
    const info = providerSettings(db, owner);
    assert.deepEqual(info, { baseUrl: AHRAMPAY_PRODUCTION, configured: true, canManage: true });
    assert.ok(loadAhramPay(db, admin.organizationId));
    assert.equal(loadAhramPay(db, 'another-organization'), null);
    saveProviderSettings(db, owner, { token: 'rotated-synthetic' }, 'test');
    const item = submitRequest(
      db,
      clients[0],
      {
        requestId: 'settings-request',
        kind: 'transfer',
        phone: '01012345678',
        amountLyd: 200,
        rateVersion: 1,
      },
      'test',
    ).item;
    queueAhramPay(db, admin, item.id, { requestId: 'queue-settings-request', expectedVersion: 1 }, 'test');
    assert.throws(() => saveProviderSettings(db, owner, { token: 'unsafe-switch' }, 'test'), /غير محسومة/);
  } finally {
    db.close();
  }
});
