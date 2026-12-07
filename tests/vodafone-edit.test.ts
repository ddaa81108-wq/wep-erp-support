import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vodafoneFixture, testProof } from './helpers/vodafoneFixture.ts';
import { submitRequest, decideRequest, setRate } from '../src/server/vodafone/commands.ts';
import { amendTransfer } from '../src/server/vodafone/amendTransfer.ts';
import { profile } from '../src/server/vodafone/reads.ts';
import { prepareDispatch } from '../src/server/vodafone/executors.ts';
const code = (c: string) => (e: unknown) => !!e && typeof e === 'object' && 'code' in e && e.code === c;
test('pending transfer edits keep original quote, own scope, no ledger effect, exactly-once response replay', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    const q = profile(db, clients[0]);
    const original = submitRequest(
      db,
      clients[0],
      {
        requestId: 'edit-source-001',
        kind: 'transfer',
        amountLyd: 100,
        phone: '01011111111',
        rateVersion: q.rateVersion,
        rateQuote: q.rateQuote,
      },
      'test',
    ).item;
    setRate(db, admin, { rate: '6', expectedVersion: 1 }, 'test');
    const body = {
      requestId: 'edit-command-001',
      expectedVersion: 1,
      phone: '01111111111',
      amountEgp: 1045,
      note: 'تصحيح الرقم والقيمة',
    };
    assert.throws(() => amendTransfer(db, clients[1], original.id, body, 'test'), code('NOT_FOUND'));
    assert.throws(() => amendTransfer(db, admin, original.id, body, 'test'));
    assert.throws(
      () => amendTransfer(db, clients[0], original.id, { ...body, rateMicros: 1 }, 'test'),
      code('VF_FIELD_NOT_ALLOWED'),
    );
    const saved = amendTransfer(db, clients[0], original.id, body, 'test').item;
    assert.equal(saved.version, 2);
    assert.equal(saved.phone, body.phone);
    assert.equal(saved.egpUnits, 1045);
    assert.equal(saved.lydUnits, 200);
    assert.equal(saved.rateMicros, 5225000);
    assert.equal(saved.canEdit, true);
    for (let i = 0; i < 20; i++)
      assert.equal(amendTransfer(db, clients[0], original.id, body, 'retry').item.version, 2);
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
    assert.equal(db.prepare('SELECT count(*) n FROM vf_requests').get()!.n, 1);
    assert.equal(
      db.prepare("SELECT count(*) n FROM audit_log WHERE action='vodafone.request.edit'").get()!.n,
      1,
    );
    assert.throws(
      () => amendTransfer(db, clients[0], original.id, { ...body, amountEgp: 2090 }, 'test'),
      code('VF_KEY_REUSED'),
    );
    assert.throws(
      () =>
        decideRequest(
          db,
          admin,
          original.id,
          { requestId: 'edit-stale-start', action: 'start', expectedVersion: 1 },
          'test',
        ),
      code('VF_VERSION_CONFLICT'),
    );
    decideRequest(
      db,
      admin,
      original.id,
      { requestId: 'edit-start-new', action: 'start', expectedVersion: 2 },
      'test',
    );
    assert.throws(
      () =>
        amendTransfer(
          db,
          clients[0],
          original.id,
          { ...body, requestId: 'edit-after-start', expectedVersion: 3 },
          'test',
        ),
      code('VF_EDIT_CLOSED'),
    );
    decideRequest(
      db,
      admin,
      original.id,
      {
        requestId: 'edit-complete-001',
        action: 'complete',
        expectedVersion: 3,
        proof: testProof,
        senderPhone: '1234',
        confirmExecution: true,
      },
      'test',
    );
    assert.equal(profile(db, clients[0]).balanceUnits, 100);
    // A lost edit reply remains safe even after the administrator starts/completes it.
    assert.equal(amendTransfer(db, clients[0], original.id, body, 'retry').item.version, 2);
    assert.equal(profile(db, clients[0]).balanceUnits, 100);
  } finally {
    db.close();
  }
});
test('cooldown survives edits away from recipient, ignores own request only and checks newly edited destinations', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    const make = (key: string, phone: string) =>
      submitRequest(
        db,
        clients[0],
        { requestId: key, kind: 'transfer', phone, amountLyd: 100, rateVersion: 1 },
        'test',
      ).item;
    const a = make('edit-cooldown-a', '01011111111');
    const b = make('edit-cooldown-b', '01111111111');
    assert.throws(
      () =>
        amendTransfer(
          db,
          clients[0],
          a.id,
          { requestId: 'edit-to-repeat', expectedVersion: 1, phone: b.phone, amountLyd: 100 },
          'test',
        ),
      code('VF_DUPLICATE_TRANSFER_COOLDOWN'),
    );
    const same = amendTransfer(
      db,
      clients[0],
      a.id,
      {
        requestId: 'edit-note-only',
        expectedVersion: 1,
        phone: a.phone,
        amountLyd: 100,
        note: 'تعديل ملاحظة',
      },
      'test',
    ).item;
    assert.equal(same.version, 2);
    const moved = amendTransfer(
      db,
      clients[0],
      a.id,
      { requestId: 'edit-away-new-phone', expectedVersion: 2, phone: '01211111111', amountLyd: 101 },
      'test',
    ).item;
    assert.throws(() => make('edit-bypass-old', '01011111111'), code('VF_DUPLICATE_TRANSFER_COOLDOWN'));
    assert.throws(() => make('edit-bypass-new', '01211111111'), code('VF_RECIPIENT_COOLDOWN'));
    const other = submitRequest(
      db,
      clients[1],
      { requestId: 'edit-other-user', kind: 'transfer', phone: a.phone, amountLyd: 100, rateVersion: 1 },
      'test',
    ).item;
    assert.ok(other.id);
    const locked = prepareDispatch(
      db,
      admin,
      moved.id,
      { requestId: 'edit-prepared-01', expectedVersion: 3, providerKey: 'future-api' },
      'test',
    );
    assert.ok(locked.payload);
    assert.throws(
      () =>
        amendTransfer(
          db,
          clients[0],
          a.id,
          { requestId: 'edit-prepared-02', expectedVersion: 4, phone: '01511111111', amountLyd: 200 },
          'test',
        ),
      code('VF_EDIT_CLOSED'),
    );
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
  } finally {
    db.close();
  }
});
test('execution first, cancelled and deposit edits are blocked; database guard prevents mutations of executing amounts', async () => {
  const { db, admin, clients } = await vodafoneFixture();
  try {
    for (const action of ['start', 'cancel']) {
      const r = submitRequest(
        db,
        clients[0],
        {
          requestId: 'edit-closed-' + action,
          kind: 'transfer',
          phone: action === 'start' ? '01011111111' : '01111111111',
          amountLyd: 100,
          rateVersion: 1,
        },
        'test',
      ).item;
      decideRequest(
        db,
        admin,
        r.id,
        { requestId: 'edit-close-' + action, action, expectedVersion: 1, reason: 'الرقم غير صحيح' },
        'test',
      );
      assert.throws(
        () =>
          amendTransfer(
            db,
            clients[0],
            r.id,
            { requestId: 'edit-after-' + action, expectedVersion: 1, phone: r.phone, amountEgp: 1045 },
            'test',
          ),
        code('VF_VERSION_CONFLICT'),
      );
      assert.throws(() =>
        db.prepare('UPDATE vf_requests SET phone=?,version=version+1 WHERE id=?').run('01511111111', r.id),
      );
    }
    const pay = submitRequest(
      db,
      clients[0],
      { requestId: 'edit-not-deposit', kind: 'payment', amountLyd: 100 },
      'test',
    ).item;
    assert.throws(
      () =>
        amendTransfer(
          db,
          clients[0],
          pay.id,
          { requestId: 'edit-deposit-err', expectedVersion: 1, phone: '01511111111', amountLyd: 200 },
          'test',
        ),
      code('VF_EDIT_CLOSED'),
    );
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
  } finally {
    db.close();
  }
});
test('note/phone-only edit preserves both rounded monetary amounts without reverse conversion', async () => {
  const { db, clients } = await vodafoneFixture();
  try {
    for (const [i, source] of ['LYD', 'EGP'].entries()) {
      const r = submitRequest(
        db,
        clients[0],
        {
          requestId: 'edit-rounded-source-' + i,
          kind: 'transfer',
          phone: i ? '01111111111' : '01011111111',
          ...(source === 'LYD' ? { amountLyd: 150 } : { amountEgp: 1000 }),
          rateVersion: 1,
        },
        'test',
      ).item;
      const b = {
        requestId: 'edit-rounded-note-' + i,
        expectedVersion: 1,
        phone: r.phone,
        preserveAmount: true,
        note: 'تصحيح الملاحظة فقط',
      };
      const edited = amendTransfer(db, clients[0], r.id, b, 'test').item;
      assert.equal(edited.lydUnits, r.lydUnits);
      assert.equal(edited.egpUnits, r.egpUnits);
      assert.equal(edited.rateMicros, r.rateMicros);
      assert.equal(amendTransfer(db, clients[0], r.id, b, 'retry').item.lydUnits, r.lydUnits);
      assert.throws(
        () =>
          amendTransfer(
            db,
            clients[0],
            r.id,
            { ...b, requestId: 'edit-mixed-mode-' + i, expectedVersion: 2, amountEgp: 1 },
            'test',
          ),
        code('VF_AMOUNT_SOURCE'),
      );
    }
    assert.equal(profile(db, clients[0]).balanceUnits, -100);
  } finally {
    db.close();
  }
});
