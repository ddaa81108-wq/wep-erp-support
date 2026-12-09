import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { createClientAccount } from '../src/server/vodafone/createAccount.ts';
import { createCustomer } from '../src/server/domain/customers.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import type { AddressInfo } from 'node:net';
test('customer login accepts digits and usernames without @ or domain, without changing password/role rules', async () => {
  const { db, admin } = await vodafoneFixture();
  const server = createApp(
    db,
    loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
  );
  await listen(server, '127.0.0.1', 0);
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    for (const [i, login] of ['1111', '1111@1111', 'عميل123', 'USER.123'].entries()) {
      const card = String(
        (
          createCustomer(
            db,
            admin,
            { name: 'عميل اسم ' + i, openingBalance: 0, requestId: 'login-card-' + i },
            'test',
          ).body.customer as { id: string }
        ).id,
      );
      const input = {
        requestId: 'plain-login-' + i,
        username: login,
        displayName: 'عميل تجريبي',
        customerId: card,
        temporaryPassword: 'SyntheticTemp123!',
        priceTier: 2,
      };
      const created = await createClientAccount(db, admin, input, 'test');
      const row = db
        .prepare('SELECT username,email,must_change_password,role,account_type FROM users WHERE id=?')
        .get(String(created.account.id))!;
      assert.equal(row.username, login.toLowerCase());
      assert.equal(row.email, null);
      assert.equal(row.role, 'employee');
      assert.equal(row.account_type, 'vodafone_customer');
      assert.equal(row.must_change_password, 1);
      assert.equal((await createClientAccount(db, admin, input, 'retry')).account.id, created.account.id);
      const res = await fetch(base + '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client-Api-Version': '1', 'X-Abdo-Portal': 'vodafone' },
        body: JSON.stringify({ username: login, password: 'SyntheticTemp123!' }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.data.user.mustChangePassword, true);
    }
    const card = String(
      (
        createCustomer(
          db,
          admin,
          { name: 'عميل التحقق', openingBalance: 0, requestId: 'login-invalid-card' },
          'test',
        ).body.customer as { id: string }
      ).id,
    );
    for (const username of ['aa', 'has space', '<script>', 'x'.repeat(81)])
      await assert.rejects(() =>
        createClientAccount(
          db,
          admin,
          {
            requestId: 'bad-name-' + username.length,
            username,
            displayName: 'تجريبي',
            customerId: card,
            temporaryPassword: 'SyntheticTemp123!',
          },
          'test',
        ),
      );
    await assert.rejects(
      () =>
        createClientAccount(
          db,
          admin,
          {
            requestId: 'duplicate-login-01',
            username: '1111',
            displayName: 'تجريبي',
            customerId: card,
            temporaryPassword: 'SyntheticTemp123!',
          },
          'test',
        ),
      (e) => !!e && typeof e === 'object' && 'code' in e && e.code === 'VF_EMAIL_USED',
    );
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    db.close();
  }
});
