import type { AppDatabase } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import type { PurchaseFlowSummary, PurchaseContinuousSummary } from '../../shared/purchaseContinuous.ts';
import { businessDayRange, currentBusinessDate } from './reports/businessDates.ts';
import { requirePermission } from '../http/guards.ts';
import { badRequest } from '../http/errors.ts';

export function requireContinuousHistoryPermission(
  actor: AuthenticatedUser,
  status: unknown,
  continuous: boolean,
) {
  if (continuous && status === 'finalized') requirePermission(actor, 'purchases.finalize');
}
/** Date scopes are read-only summaries; legacy day rows are never counted as transactions. */
export function continuousPurchaseSummary(
  db: AppDatabase,
  organizationId: string,
  merchantId: string,
  now = new Date(),
): PurchaseContinuousSummary {
  const date = currentBusinessDate(now),
    today = businessDayRange(date, 'Africa/Tripoli');
  const monthStart = businessDayRange(date.slice(0, 7) + '-01', 'Africa/Tripoli').start;
  const nextMonth = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 1))
    .toISOString()
    .slice(0, 10);
  const monthEnd = businessDayRange(nextMonth, 'Africa/Tripoli').start;
  const safe = (value: bigint) => {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER))
      throw badRequest('PURCHASE_TOTAL_OUT_OF_RANGE', 'إجمالي المشتريات تجاوز نطاق الحساب الآمن.');
    return Number(value);
  };
  const summarize = (start: string, end: string): PurchaseFlowSummary => {
    const query = db.prepare(`SELECT COUNT(*) count,COALESCE(SUM(result_units),0) result,
      COALESCE(SUM(paid_units),0) paid,COALESCE(SUM(egp_value_units),0) egp,
      COALESCE(SUM(CASE WHEN item_code='vodafone_cash' THEN egp_value_units ELSE 0 END),0) vodafone,
      COALESCE(SUM(vodafone_consumed_units),0) consumed
      FROM purchase_entries WHERE organization_id=? AND merchant_id=? AND deleted_at IS NULL
      AND created_at>=? AND created_at<?`);
    query.setReadBigInts(true);
    const row = query.get(organizationId, merchantId, start, end) as Record<string, bigint>;
    return {
      count: safe(row.count),
      resultUnits: safe(row.result),
      paidUnits: safe(row.paid),
      netChangeUnits: safe(row.result - row.paid),
      egpValueUnits: safe(row.egp),
      vodafoneValueUnits: safe(row.vodafone),
      vodafoneConsumedUnits: safe(row.consumed),
    };
  };
  const opening = db
    .prepare(
      'SELECT previous_debt_units debt,previous_vodafone_units vodafone FROM purchase_days WHERE organization_id=? AND merchant_id=? ORDER BY day_number LIMIT 1',
    )
    .get(organizationId, merchantId)!;
  return {
    date,
    openingDebtUnits: Number(opening.debt),
    openingVodafoneUnits: Number(opening.vodafone),
    periods: {
      today: summarize(today.start, today.end),
      month: summarize(monthStart, monthEnd),
      all: summarize('', '9999'),
    },
  };
}
