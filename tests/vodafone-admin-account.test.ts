import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { createClientAccount } from '../src/server/vodafone/createAccount.ts';
import { createCustomer } from '../src/server/domain/customers.ts';
import { verifyPassword } from '../src/server/security/password.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
test('admin-created customer is card-bound, idempotent, credential-safe and forced to change password before API access', async () => {
  const { db, admin, clients, cards } = await vodafoneFixture();
  const card = String(
    (
      createCustomer(
        db,
        admin,
        { name: 'عميل البريد التجريبي', openingBalance: 75, requestId: 'email-client-fixture' },
        'test',
      ).body.customer as { id: string }
    ).id,
  );
  const input = {
    requestId: 'admin-create-customer-fixed-key',
    customerId: card,
    email: 'Customer.Demo@example.test',
    displayName: 'عميل البريد',
    temporaryPassword: 'SyntheticTemp123!',
  };
  const server = createApp(
    db,
    loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
  );
  await listen(server, '127.0.0.1', 0);
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    await assert.rejects(() => createClientAccount(db, clients[0], input, 'test'));
    const created = await createClientAccount(db, admin, input, 'test'),
      id = String(created.account.id);
    const row = db.prepare('SELECT * FROM users WHERE id=?').get(id)!;
    assert.equal(row.username, 'customer.demo@example.test');
    assert.equal(row.role, 'employee');
    assert.equal(row.is_owner, 0);
    assert.equal(row.account_type, 'vodafone_customer');
    assert.equal(row.must_change_password, 1);
    assert.ok(await verifyPassword(input.temporaryPassword, String(row.password_hash)));
    assert.equal(
      db.prepare('SELECT customer_id FROM vf_accounts WHERE user_id=?').get(id)!.customer_id,
      card,
    );
    assert.equal((await createClientAccount(db, admin, input, 'retry')).account.id, id);
    await assert.rejects(() =>
      createClientAccount(db, admin, { ...input, temporaryPassword: 'DifferentTemp123!' }, 'bad-replay'),
    );
    await assert.rejects(() =>
      createClientAccount(
        db,
        admin,
        { ...input, requestId: 'another-email-account', customerId: cards[0] },
        'test',
      ),
    );
    assert.ok(
      !JSON.stringify(db.prepare('SELECT * FROM idempotency_keys').all()).includes(input.temporaryPassword),
    );
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM audit_log').all()).includes(input.temporaryPassword));
    async function post(path: string, body: Record<string, unknown>, cookie = '', csrf = '') {
      const response = await fetch(base + path, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-client-api-version': '1', 'x-abdo-portal': 'vodafone',
          cookie,
          'x-csrf-token': csrf,
        },
        body: JSON.stringify(body),
      });
      return {
        status: response.status,
        body: (await response.json()) as any,
        cookie: response.headers.get('set-cookie')?.match(/abdo_vodafone_session=([^;]+)/)?.[1],
      };
    }
    const login = await post('/api/auth/login', {
      username: input.email.toLowerCase(),
      password: input.temporaryPassword,
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.data.user.mustChangePassword, true);
    const cookie = 'abdo_vodafone_session=' + login.cookie,
      csrf = login.body.data.csrfToken;
    const denied = await fetch(base + '/api/vodafone/me', { headers: { cookie, 'x-abdo-portal': 'vodafone' } });
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error.code, 'PASSWORD_CHANGE_REQUIRED');
    const extra = createSession(db, id, '1', 12);
    assert.equal(
      (
        await post(
          '/api/auth/change-password',
          { currentPassword: input.temporaryPassword, newPassword: input.temporaryPassword },
          cookie,
          csrf,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await post(
          '/api/auth/change-password',
          { currentPassword: input.temporaryPassword, newPassword: 'PrivateCustomer456!' },
          cookie,
          csrf,
        )
      ).status,
      200,
    );
    const me = await fetch(base + '/api/vodafone/me', { headers: { cookie, 'x-abdo-portal': 'vodafone' } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).data.balanceUnits, 75);
    assert.equal(
      (await fetch(base + '/api/me', { headers: { cookie: 'abdo_vodafone_session=' + extra.token, 'x-abdo-portal': 'vodafone' } })).status,
      401,
    );
    assert.equal(
      (
        await post('/api/auth/login', {
          username: input.email.toLowerCase(),
          password: input.temporaryPassword,
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await post('/api/auth/login', {
          username: input.email.toLowerCase(),
          password: 'PrivateCustomer456!',
        })
      ).status,
      200,
    );
    assert.equal((await createClientAccount(db, admin, input, 'late-replay')).account.id, id);
    assert.ok(
      await verifyPassword(
        'PrivateCustomer456!',
        String(db.prepare('SELECT password_hash FROM users WHERE id=?').get(id)!.password_hash),
      ),
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
