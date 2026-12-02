import { randomUUID } from 'node:crypto';
import { openDatabase } from '../../src/server/db/database.ts';
import { fixtureAdmin } from './financialFixture.ts';
import { listPurchases } from '../../src/server/domain/purchaseQueries.ts';
import { createPurchaseEntry } from '../../src/server/domain/purchaseEntryCommands.ts';
import { setPurchaseOpening, finalizePurchaseDay } from '../../src/server/domain/purchaseDayCommands.ts';
import { setEgyptianDepositRate } from '../../src/server/modules/treasury/exchangeRates.ts';

export function purchaseContinuousFixture() {
  const db = openDatabase(':memory:'),
    actor = fixtureAdmin(db);
  setEgyptianDepositRate(db, actor, '5.225');
  const read = (key = 'al_bayan', before: number | null = null, limit = 100) =>
    listPurchases(db, actor, key, before, limit, undefined, true);
  let state = read();
  setPurchaseOpening(
    db,
    actor,
    'al_bayan',
    { expectedDayVersion: state.day.version, previousDebtUnits: 1000, previousVodafoneUnits: 500 },
    'test',
  );
  const input = (value: number, paid: number, consumed: number, itemCode = 'custom') => ({
    requestId: randomUUID(),
    expectedDayVersion: read().day.version,
    itemCode,
    itemLabel: itemCode === 'custom' ? 'عملية تجريبية' : 'فودافون كاش',
    egpValueUnits: value,
    calculationMode: 'divide',
    exchangeRate: '1',
    paidUnits: paid,
    vodafoneConsumedUnits: consumed,
  });
  const first = createPurchaseEntry(
    db,
    actor,
    'al_bayan',
    { ...input(200, 20, 10, 'vodafone_cash'), exchangeRate: '2' },
    'fixture',
  );
  state = read();
  finalizePurchaseDay(
    db,
    actor,
    'al_bayan',
    { requestId: randomUUID(), expectedDayVersion: state.day.version },
    'fixture',
  );
  const second = createPurchaseEntry(db, actor, 'al_bayan', input(300, 100, 30), 'fixture');
  state = read();
  finalizePurchaseDay(
    db,
    actor,
    'al_bayan',
    { requestId: randomUUID(), expectedDayVersion: state.day.version },
    'fixture',
  );
  return { db, actor, read, input, first, second };
}
