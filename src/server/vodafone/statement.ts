import type { AppDatabase } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { customerLedger } from '../domain/customerQueries.ts';
import { badRequest, notFound } from '../http/errors.ts';
import { admin, binding } from './support.ts';

/** Read the existing ledger; never create a second financial record or balance. */
export function accountStatement(db: AppDatabase, user: AuthenticatedUser, url: URL) {
  const staff = user.accountType !== 'vodafone_customer';
  if (staff) admin(user);
  const requested = url.searchParams.get('customerId');
  const customerId = staff ? requested : String(binding(db, user).customer_id);
  if (!staff && requested && requested !== customerId) throw notFound('vf-account');
  if (customerId) {
    if (
      !db
        .prepare(`SELECT 1 FROM vf_accounts WHERE customer_id=? AND organization_id=?`)
        .get(customerId, user.organizationId)
    )
      throw notFound('vf-account');
    const query = new URL(url);
    query.searchParams.set('limit', '50');
    const ledger = customerLedger(db, customerId, query, user.organizationId);
    let balance = BigInt(ledger.pageOpeningBalanceUnits);
    const items = ledger.items
      .map((row) => {
        if (row.status === 'posted')
          balance += BigInt(row.type === 'debt' ? row.amountUnits : -row.amountUnits);
        return {
          id: row.id,
          customerId,
          customerName: ledger.customer.name,
          date: row.transactionDate,
          type: row.type,
          amountUnits: row.amountUnits,
          status: row.status,
          reference: row.referenceNo,
          description: 'displayNote' in row ? String(row.displayNote) : row.note,
          actorName: row.actorName,
          balanceUnits: Number(balance),
        };
      })
      .reverse();
    return { items, nextCursor: ledger.nextCursor, balanceUnits: ledger.customer.balanceUnits };
  }
  const before = url.searchParams.get('before');
  if (before !== null && !/^[1-9]\d{0,14}$/.test(before)) throw badRequest('VF_FILTER', 'مرشح غير صالح.');
  const rows = db
    .prepare(
      `SELECT t.rowid AS cursor,t.id,t.customer_id,c.name,t.transaction_date,
    t.entry_type,t.amount_units,t.transaction_status,t.reference_no,t.note,t.actor_name
    FROM debt_transactions t JOIN customers c ON c.id=t.customer_id
    WHERE c.organization_id=? AND c.section_key='customer_debts' AND c.deleted_at IS NULL
      AND EXISTS(SELECT 1 FROM vf_accounts a WHERE a.customer_id=c.id AND a.organization_id=c.organization_id)
      AND t.deleted_at IS NULL AND t.transaction_status<>'corrected'
      AND (? IS NULL OR t.rowid<?) ORDER BY t.rowid DESC LIMIT 51`,
    )
    .all(user.organizationId, before, before);
  const visible = rows.slice(0, 50);
  return {
    items: visible.map((row) => ({
      id: String(row.id),
      customerId: String(row.customer_id),
      customerName: String(row.name),
      date: String(row.transaction_date),
      type: String(row.entry_type),
      amountUnits: Number(row.amount_units),
      status: String(row.transaction_status),
      reference: String(row.reference_no),
      description: String(row.note),
      actorName: String(row.actor_name),
      balanceUnits: null,
    })),
    nextCursor: rows.length > 50 ? String(visible.at(-1)!.cursor) : null,
    balanceUnits: null,
  };
}
