import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { submitRequest, setRate } from '../src/server/vodafone/commands.ts';
import { assertTransferCooldown } from '../src/server/vodafone/transferCooldown.ts';
import { recipientNumber, senderNumber } from '../src/server/vodafone/support.ts';
import { HttpError } from '../src/server/http/errors.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
const code = (value: string) => (error: unknown) => error instanceof HttpError && error.code === value;
test('VF recipient accepts only 11 local digits with four allowed prefixes; sender policy stays independent', () => {
  for (const prefix of ['010', '011', '012', '015'])
    assert.equal(recipientNumber(prefix + '12345678'), prefix + '12345678');
  assert.equal(recipientNumber('٠١٠١٢٣٤٥٦٧٨'), '01012345678');
  for (const number of [
    '01312345678',
    '01412345678',
    '01912345678',
    '09123456789',
    '0101234567',
    '010123456789',
    '+201012345678',
    '201012345678',
    '010 12345678',
    '010-12345678',
    '0101234A678',
  ])
    assert.throws(() => recipientNumber(number), code('VF_PHONE'));
  assert.equal(senderNumber('+201012345678'), '01012345678');
  assert.equal(senderNumber('0012'), '0012');
});
test('VF exact 10/20-minute boundaries, oldest matching amount and unchanged balances', async () => {
  const { db, admin, clients, cards } = await vodafoneFixture();
  try {
    const body = {
      requestId: randomUUID(),
      kind: 'transfer',
      phone: '01012345678',
      amountLyd: 100,
      rateVersion: 1,
    };
    const first = submitRequest(db, clients[0], body, 'test').item,
      at = Date.parse(first.createdAt);
    assert.throws(
      () =>
        assertTransferCooldown(
          db,
          admin.organizationId,
          cards[0],
          first.phone,
          first.egpUnits! + 1,
          at + 599999,
        ),
      code('VF_RECIPIENT_COOLDOWN'),
    );
    assert.doesNotThrow(() =>
      assertTransferCooldown(
        db,
        admin.organizationId,
        cards[0],
        first.phone,
        first.egpUnits! + 1,
        at + 600000,
      ),
    );
    assert.throws(
      () =>
        assertTransferCooldown(
          db,
          admin.organizationId,
          cards[0],
          first.phone,
          first.egpUnits!,
          at + 1199999,
        ),
      code('VF_DUPLICATE_TRANSFER_COOLDOWN'),
    );
    assert.doesNotThrow(() =>
      assertTransferCooldown(db, admin.organizationId, cards[0], first.phone, first.egpUnits!, at + 1200000),
    );
    for (let i = 0; i < 20; i++) assert.equal(submitRequest(db, clients[0], body, 'retry').item.id, first.id);
    assert.throws(
      () => submitRequest(db, clients[0], { ...body, requestId: randomUUID() }, 'test'),
      code('VF_DUPLICATE_TRANSFER_COOLDOWN'),
    );
    assert.throws(
      () => submitRequest(db, clients[0], { ...body, requestId: randomUUID(), amountLyd: 101 }, 'test'),
      code('VF_RECIPIENT_COOLDOWN'),
    );
    db.prepare('UPDATE vf_transfer_attempts SET created_at=? WHERE request_id=?').run(
      new Date(Date.now() - 11 * 60000).toISOString(),
      first.id,
    );
    assert.throws(
      () => submitRequest(db, clients[0], { ...body, requestId: randomUUID() }, 'test'),
      code('VF_DUPLICATE_TRANSFER_COOLDOWN'),
    );
    const second = submitRequest(
      db,
      clients[0],
      { ...body, requestId: randomUUID(), amountLyd: 101 },
      'test',
    ).item;
    assert.throws(
      () =>
        assertTransferCooldown(
          db,
          admin.organizationId,
          cards[0],
          first.phone,
          first.egpUnits!,
          Date.parse(second.createdAt) + 2 * 60000,
        ),
      code('VF_DUPLICATE_TRANSFER_COOLDOWN'),
    );
    assert.equal(
      db.prepare('SELECT current_balance_units n FROM customers WHERE id=?').get(cards[0])!.n,
      -100,
    );
    assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_requests').get()!.n, 2);
    db.prepare('UPDATE vf_transfer_attempts SET created_at=? WHERE request_id=?').run(
      new Date(Date.parse(second.createdAt) - 2 * 60000).toISOString(),
      first.id,
    );
    assert.throws(
      () =>
        assertTransferCooldown(
          db,
          admin.organizationId,
          cards[0],
          first.phone,
          first.egpUnits!,
          Date.parse(second.createdAt) + 2 * 60000,
        ),
      (error) =>
        error instanceof HttpError &&
        (error.details as { retryAfterSeconds: number }).retryAfterSeconds === 960,
      'An older identical value must still impose its full wait',
    );
    assert.doesNotThrow(() => submitRequest(db, clients[1], { ...body, requestId: randomUUID() }, 'test'));
    assert.doesNotThrow(() =>
      submitRequest(db, clients[0], { requestId: randomUUID(), kind: 'payment', amountLyd: 100 }, 'test'),
    );
  } finally {
    db.close();
  }
});
test('VF compares the real Egyptian transfer value even if the quoted exchange rate changes', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    const request = {
      requestId: randomUUID(),
      kind: 'transfer',
      phone: '01012345678',
      amountLyd: 100,
      rateVersion: 1,
    };
    assert.equal(submitRequest(db, clients[0], request, 'test').item.egpUnits, 522);
    setRate(db, admin, { rate: '2.61', expectedVersion: 1 }, 'test');
    assert.throws(
      () =>
        submitRequest(
          db,
          clients[0],
          { ...request, requestId: randomUUID(), amountLyd: 200, rateVersion: 2 },
          'test',
        ),
      code('VF_DUPLICATE_TRANSFER_COOLDOWN'),
    );
    assert.throws(
      () => submitRequest(db, clients[0], { ...request, requestId: randomUUID(), rateVersion: 2 }, 'test'),
      code('VF_RECIPIENT_COOLDOWN'),
    );
  } finally {
    db.close();
  }
});
test('VF concurrent fresh request ids to the same recipient accept one request only', async () => {
  const { db, clients } = await vodafoneFixture(),
    session = createSession(db, clients[0].id, '1', 12);
  const server = createApp(
    db,
    loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
  );
  await listen(server, '127.0.0.1', 0);
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    const replies = await Promise.all(
      Array.from({ length: 20 }, () =>
        fetch(base + '/api/vodafone/requests', {
          method: 'POST',
          headers: {
            cookie: 'abdo_vodafone_session=' + session.token, 'x-abdo-portal': 'vodafone',
            'content-type': 'application/json',
            'x-client-api-version': '1',
            'x-csrf-token': session.csrfToken,
          },
          body: JSON.stringify({
            requestId: randomUUID(),
            kind: 'transfer',
            phone: '01012345678',
            amountLyd: 100,
            rateVersion: 1,
          }),
        }),
      ),
    );
    assert.equal(replies.filter((r) => r.status === 200).length, 1);
    assert.equal(replies.filter((r) => r.status === 409).length, 19);
    const blocked = await replies.find((r) => r.status === 409)!.json();
    assert.equal(blocked.error.code, 'VF_DUPLICATE_TRANSFER_COOLDOWN');
    assert.ok(blocked.error.details.retryAfterSeconds > 1100);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_requests').get()!.n, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
