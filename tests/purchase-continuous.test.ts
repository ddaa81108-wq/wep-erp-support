import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { purchaseContinuousFixture } from './helpers/purchaseContinuousFixture.ts';
import { continuousPurchaseSummary } from '../src/server/domain/purchaseContinuous.ts';
import {
  createPurchaseEntry,
  updatePurchaseEntry,
  deletePurchaseEntry,
} from '../src/server/domain/purchaseEntryCommands.ts';
import { listPurchases } from '../src/server/domain/purchaseQueries.ts';
import { reconcileFinancials } from '../src/server/domain/financialReconciliation.ts';
import { purchaseRunningBalances } from '../src/client/sections/purchases/purchaseRunningBalance.ts';

test('continuous purchases preserve legacy balances, isolate merchants, page exact running balances and never create daily carries', () => {
  const { db, actor, read, input } = purchaseContinuousFixture();
  try {
    const before = db.prepare('SELECT * FROM purchase_days ORDER BY day_number').all();
    assert.equal(read().registerTotals.remainingUnits, 1280);
    assert.equal(read().registerTotals.vodafoneRemainingUnits, 660);
    assert.deepEqual(db.prepare('SELECT * FROM purchase_days ORDER BY day_number').all(), before);
    let expected = 1280n,
      expectedVodafone = 660n;
    const count = db.prepare('SELECT COUNT(*) n FROM purchase_days').get()!.n;
    for (let i = 0; i < 125; i++) {
      const value = (i * 7919) % 1000000,
        paid = (i * 3571) % 10000,
        consumed = i % 7;
      const body = input(value, paid, consumed, i % 3 === 0 ? 'vodafone_cash' : 'custom');
      createPurchaseEntry(db, actor, 'al_bayan', body, 'test', true);
      assert.ok(createPurchaseEntry(db, actor, 'al_bayan', body, 'test', true).replayed);
      expected += BigInt(value) - BigInt(paid);
      expectedVodafone += BigInt(i % 3 === 0 ? value : 0) - BigInt(consumed);
      assert.equal(read().registerTotals.remainingUnits, Number(expected));
    }
    assert.equal(db.prepare('SELECT COUNT(*) n FROM purchase_days').get()!.n, count);
    const newest = read('al_bayan', null, 20),
      oldest = read('al_bayan', newest.nextBefore, 200);
    assert.equal(newest.entries.length, 20);
    assert.ok(newest.nextBefore);
    assert.equal(newest.continuous!.periods.all.count, 127);
    assert.equal(newest.registerTotals.remainingUnits, Number(expected));
    assert.equal(newest.registerTotals.vodafoneRemainingUnits, Number(expectedVodafone));
    const combined = [...oldest.entries, ...newest.entries],
      balances = purchaseRunningBalances(combined, Number(expected));
    assert.equal(combined.length, 127);
    assert.equal(balances.get(combined[0].id)!.before, 1000);
    assert.equal(read('simsim').registerTotals.remainingUnits, 0);
    assert.equal(reconcileFinancials(db).status, 'matched');
  } finally {
    db.close();
  }
});

test('continuous historical edits/deletes propagate once, retain rates/dates and require historical permission', () => {
  const { db, actor, read, input, first } = purchaseContinuousFixture();
  try {
    const old = read().entries[0];
    const body = {
      ...input(400, 20, 10, 'vodafone_cash'),
      exchangeRate: '2',
      expectedDayVersion: old.dayVersion,
      expectedVersion: old.version,
    };
    assert.throws(() => updatePurchaseEntry(db, actor, 'al_bayan', old.id, body, 'legacy'), {
      code: 'PURCHASE_DAY_FINALIZED',
    });
    const employee = { ...actor, role: 'employee' as const, permissions: new Set(['purchases.write']) };
    assert.throws(() => updatePurchaseEntry(db, employee, 'al_bayan', old.id, body, 'test', true), {
      code: 'PERMISSION_DENIED',
    });
    updatePurchaseEntry(db, actor, 'al_bayan', first.entryId, body, 'test', true);
    assert.ok(updatePurchaseEntry(db, actor, 'al_bayan', first.entryId, body, 'test', true).replayed);
    assert.equal(read().registerTotals.remainingUnits, 1380);
    assert.equal(read().registerTotals.vodafoneRemainingUnits, 860);
    assert.equal(read().entries[0].createdAt, old.createdAt);
    assert.equal(read().entries[0].exchangeRate, 2);
    const updated = read().entries[0];
    assert.throws(
      () =>
        updatePurchaseEntry(
          db,
          actor,
          'al_bayan',
          old.id,
          { ...body, requestId: randomUUID() },
          'test',
          true,
        ),
      { code: 'VERSION_CONFLICT' },
    );
    const deletion = {
      requestId: randomUUID(),
      expectedVersion: updated.version,
      expectedDayVersion: updated.dayVersion,
    };
    deletePurchaseEntry(db, actor, 'al_bayan', old.id, deletion, 'test', true);
    assert.ok(deletePurchaseEntry(db, actor, 'al_bayan', old.id, deletion, 'test', true).replayed);
    assert.equal(read().registerTotals.remainingUnits, 1200);
    assert.equal(read().registerTotals.vodafoneRemainingUnits, 470);
    assert.equal(reconcileFinancials(db).issueCount, 0);
    assert.equal(listPurchases(db, actor, 'al_bayan', null, null).continuous, undefined);
  } finally {
    db.close();
  }
});

test('continuous calendar summaries respect Libya midnight/month boundaries and exclude deleted rows without counting carry', () => {
  const { db, actor, read, input, first, second } = purchaseContinuousFixture();
  try {
    db.prepare('UPDATE purchase_entries SET created_at=? WHERE id=?').run(
      '2026-11-30T21:59:59.999Z',
      first.entryId,
    );
    db.prepare('UPDATE purchase_entries SET created_at=? WHERE id=?').run(
      '2026-11-30T22:00:00.000Z',
      second.entryId,
    );
    const created = createPurchaseEntry(db, actor, 'al_bayan', input(1000000, 999999, 0), 'test', true);
    db.prepare('UPDATE purchase_entries SET created_at=? WHERE id=?').run(
      '2026-12-01T22:00:00.000Z',
      created.entryId,
    );
    const merchant = db.prepare('SELECT id FROM purchase_merchants WHERE merchant_key=?').get('al_bayan')!;
    const summary = continuousPurchaseSummary(
      db,
      actor.organizationId,
      String(merchant.id),
      new Date('2026-12-02T00:00:00Z'),
    );
    assert.equal(summary.date, '2026-12-02');
    assert.equal(summary.openingDebtUnits, 1000);
    assert.equal(summary.periods.today.count, 1);
    assert.equal(summary.periods.today.netChangeUnits, 1);
    assert.equal(summary.periods.month.count, 2);
    assert.equal(summary.periods.month.resultUnits, 1000300);
    assert.equal(summary.periods.all.count, 3);
    assert.equal(summary.periods.all.resultUnits, 1000400);
    const row = read().entries.find((entry) => entry.id === created.entryId)!;
    deletePurchaseEntry(
      db,
      actor,
      'al_bayan',
      row.id,
      { requestId: randomUUID(), expectedVersion: row.version, expectedDayVersion: row.dayVersion },
      'test',
      true,
    );
    assert.equal(
      continuousPurchaseSummary(
        db,
        actor.organizationId,
        String(merchant.id),
        new Date('2026-12-02T00:00:00Z'),
      ).periods.today.count,
      0,
    );
  } finally {
    db.close();
  }
});
