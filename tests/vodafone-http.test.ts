import { submitRequest } from '../src/server/vodafone/commands.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { get } from 'node:http';
import { randomUUID } from 'node:crypto';
import { vodafoneFixture, testProof } from './helpers/vodafoneFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { profile } from '../src/server/vodafone/reads.ts';
test('VF HTTP: cookie/CSRF, 20 simultaneous retries, private evidence and scoped API', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  const server = createApp(
    db,
    loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
  );
  await listen(server, '127.0.0.1', 0);
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const sessions = [admin, ...clients].map((u) => createSession(db, u.id, '1', 12));
  async function call(
    who: number,
    path: string,
    body?: Record<string, unknown>,
    extras: Record<string, string> = {},
  ) {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        cookie: who ? 'abdo_vodafone_session=' + sessions[who].token + '; abdo_session=' + sessions[0].token : 'abdo_session=' + sessions[0].token,
        ...(who ? { 'x-abdo-portal': 'vodafone' } : {}),
        'content-type': 'application/json',
        'x-client-api-version': '1',
        'x-csrf-token': sessions[who].csrfToken,
        ...extras,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { response, body: (await response.json()) as { data: any; error?: any } };
  }
  try {
    const cashHost = { host: 'cash.vip2100.com' };
    const cashGet = (path: string, cookie?: string, host = cashHost.host) => new Promise<{
      status?: number; location?: string; body: string;
    }>((resolve, reject) => {
      get(base + path, { headers: { host, ...(cookie ? { cookie } : {}) } }, (res) => {
        res.setEncoding('utf8');
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location, body }));
        res.on('error', reject);
      }).on('error', reject);
    });
    const entry = await cashGet('/?vfInvite=example');
    assert.equal(entry.status, 302);
    assert.equal(entry.location, '/vodafone?vfInvite=example');
    for (const path of ['/vodafone', '/vodafone/']) {
      const legacy = await cashGet(path + '?vfInvite=example', undefined, 'vip2100.com');
      assert.equal(legacy.status, 302);
      assert.equal(legacy.location, 'https://cash.vip2100.com/vodafone?vfInvite=example');
    }
    const adminEntry = await cashGet('/erp', undefined, 'vip2100.com');
    assert.equal(adminEntry.location, undefined);
    for (const path of ['/erp', '/api/customers', '/api/vodafone/admin/accounts']) {
      assert.equal((await cashGet(path)).status, 404);
    }
    const cashProfile = await cashGet('/api/me', 'abdo_vodafone_session=' + sessions[1].token);
    assert.equal(JSON.parse(cashProfile.body).data.user.id, clients[0].id);
    assert.equal((await fetch(base + '/api/vodafone/me')).status, 401);
    for (const path of [
      '/api/customers',
      '/api/account-search?q=a',
      '/api/users',
      '/api/events',
      '/api/changes',
      '/api/reports/overview',
      '/api/vodafone/admin/accounts',
    ])
      assert.equal((await call(1, path)).response.status, 403, path);
    const me = await call(1, '/api/me');
    assert.equal(me.body.data.user.accountType, 'vodafone_customer');
    const request = {
      requestId: randomUUID(),
      kind: 'transfer',
      phone: '01012345678',
      amountLyd: 150,
      rateVersion: 1,
    };
    assert.equal(
      (await call(1, '/api/vodafone/requests', request, { 'x-csrf-token': '' })).response.status,
      403,
    );
    assert.equal(
      (await call(1, '/api/vodafone/requests', request, { origin: 'https://evil.example' })).response.status,
      400,
    );
    const retries = await Promise.all(
      Array.from({ length: 20 }, () => call(1, '/api/vodafone/requests', request)),
    );
    assert.ok(
      retries.every((r) => r.response.status === 200),
      JSON.stringify(retries.map((r) => r.body)),
    );
    assert.equal(new Set(retries.map((r) => r.body.data.id)).size, 1);
    const id = retries[0].body.data.id;
    const localDay = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Tripoli', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const datePart = (type: string) => localDay.find((part) => part.type === type)!.value;
    const today = `${datePart('year')}-${datePart('month')}-${datePart('day')}`;
    const filtered = await call(1, `/api/vodafone/requests?kind=transfer&from=${today}&to=${today}`);
    assert.equal(filtered.response.status, 200);
    assert.equal(filtered.body.data.items[0].id, id);
    assert.equal((await call(1, '/api/vodafone/requests?from=2000-01-01&to=2000-01-31')).body.data.items.length, 0);
    assert.equal((await call(1, '/api/vodafone/requests?from=2026-02-31')).response.status, 400);
    assert.equal((await call(2, `/api/vodafone/requests?kind=transfer&from=${today}&to=${today}`)).body.data.items.some((item: {id: string}) => item.id === id), false);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_requests').get()!.n, 1);
    assert.equal((await call(1, '/api/vodafone/requests/' + id + '/receipt')).response.status, 409);
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
    const action = {
      requestId: randomUUID(),
      action: 'complete',
      expectedVersion: 1,
      proof: testProof,
      senderPhone: '1234',
      confirmExecution: true,
    };
    assert.equal((await call(1, '/api/vodafone/admin/requests/' + id, action)).response.status, 403);
    const decisions = await Promise.all(
      Array.from({ length: 20 }, () => call(0, '/api/vodafone/admin/requests/' + id, action)),
    );
    assert.ok(
      decisions.every((r) => r.response.status === 200),
      JSON.stringify(decisions.map((r) => r.body)),
    );
    assert.equal(profile(db, clients[0]).balanceUnits, 50);
    assert.equal((await call(1, '/api/vodafone/requests/' + id + '/receipt')).body.data.senderPhone, '1234');
    assert.equal((await call(2, '/api/vodafone/requests/' + id + '/receipt')).response.status, 404);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_actions').get()!.n, 1);
    const proof = '/api/vodafone/requests/' + id + '/proof';
    assert.equal((await fetch(base + proof)).status, 401);
    assert.equal(
      (await fetch(base + proof, { headers: { 'x-abdo-portal': 'vodafone', cookie: 'abdo_vodafone_session=' + sessions[2].token } })).status,
      404,
    );
    const image = await fetch(base + proof, { headers: { 'x-abdo-portal': 'vodafone', cookie: 'abdo_vodafone_session=' + sessions[1].token } });
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('cache-control'), 'private, no-store');
    assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'), testProof);
    const installment = {
      body: {
        data: submitRequest(
          db,
          clients[1],
          { requestId: randomUUID(), kind: 'payment', amountLyd: 25 },
          'legacy-test',
        ).item,
      },
    };
    const racing = await Promise.all(
      Array.from({ length: 20 }, () =>
        call(0, '/api/vodafone/admin/requests/' + installment.body.data.id, {
          requestId: randomUUID(),
          action: 'approve',
          expectedVersion: 1,
          confirmCash: true,
        }),
      ),
    );
    assert.equal(racing.filter((r) => r.response.status === 200).length, 1);
    assert.equal(racing.filter((r) => r.response.status === 409).length, 19);
    assert.equal(profile(db, clients[1]).balanceUnits, 75);
    assert.equal((await call(1, '/api/vodafone/requests?before=invalid')).response.status, 400);
    const changed = await call(0, '/api/vodafone/admin/requests/' + id, {
      ...action,
      requestId: randomUUID(),
      expectedVersion: 2,
    });
    assert.equal(changed.response.status, 409);
    db.prepare("UPDATE users SET role='admin' WHERE id=?").run(clients[0].id);
    assert.equal((await call(1, '/api/customers')).response.status, 403);
    assert.equal((await call(1, '/api/vodafone/admin/accounts')).response.status, 403);
    assert.equal((await call(1, '/api/me')).body.data.user.id, clients[0].id);
    assert.equal((await call(1, '/api/me', undefined, { 'x-abdo-portal': '' })).body.data.user.id, admin.id);
    const logout = await call(1, '/api/auth/logout', {});
    assert.equal(logout.response.status, 200);
    assert.match(logout.response.headers.get('set-cookie') ?? '', /^abdo_vodafone_session=;/);
    assert.equal((await call(0, '/api/me')).body.data.user.id, admin.id);
    assert.equal((await call(1, '/api/vodafone/me')).response.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
