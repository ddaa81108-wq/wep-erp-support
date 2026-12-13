import type { AppDatabase } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { customerAccount } from '../domain/customerAccountRepository.ts';
import { binding, admin, type Row } from './support.ts';
import type { VodafoneRequest, VodafoneProfile } from '../../shared/vodafone.ts';
import { tierRate, quoteToken } from './pricing.ts';
import { badRequest } from '../http/errors.ts';
import { convertedWholeUnits } from '../../shared/moneyCalculation.ts';
import type { ProviderResult } from './ahrampay/adapter.ts';
export function projectRequest(db: AppDatabase, row: Row, staff = false): VodafoneRequest {
  const provider = staff
    ? db.prepare('SELECT state,message,invoice,last_response_json FROM vf_provider_jobs WHERE request_id=?').get(String(row.id))
    : null;
  const execution = provider?.state === 'review' && provider.last_response_json
    ? JSON.parse(String(provider.last_response_json)) as ProviderResult
    : null;
  const executedLyd = execution?.status === 'completed' && execution.invoice === provider?.invoice && execution.amountEgp !== row.egp_units
    ? convertedWholeUnits(execution.amountEgp, Number(row.rate_micros), 'divide', 'floor')
    : null;
  return {
    ...(staff
      ? {
          providerInvoice: provider?.invoice ? String(provider.invoice) : null,
          providerState: provider ? String(provider.state) : null,
          providerMessage: String(provider?.message ?? ''),
          ...(executedLyd && execution ? { providerAmountMismatch: { executedEgp: execution.amountEgp, executedLyd } } : {}),
        }
      : {}),
    id: String(row.id),
    kind: row.kind as VodafoneRequest['kind'],
    status: row.status as VodafoneRequest['status'],
    phone: String(row.phone),
    lydUnits: Number(row.lyd_units),
    egpUnits: row.egp_units === null ? null : Number(row.egp_units),
    rateMicros: row.rate_micros === null ? null : Number(row.rate_micros),
    note: String(row.note),
    reason: String(row.reason),
    version: Number(row.version),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    ledgerTransactionId: row.ledger_transaction_id ? String(row.ledger_transaction_id) : null,
    senderPhone: String(row.sender_phone ?? ''),
    dispatchState: staff
      ? ((row.dispatch_state ??
          db.prepare('SELECT state FROM vf_dispatches WHERE request_id=?').get(String(row.id))?.state ??
          null) as string | null)
      : undefined,
    canEdit:
      row.kind === 'transfer' &&
      row.status === 'pending' &&
      (row.dispatch_state !== undefined
        ? !row.dispatch_state
        : !db.prepare('SELECT 1 FROM vf_dispatches WHERE request_id=?').get(String(row.id))),
    hasProof:
      row.has_proof !== undefined
        ? Boolean(row.has_proof)
        : Boolean(db.prepare('SELECT 1 FROM vf_proofs WHERE request_id=?').get(String(row.id))),
    ...(staff
      ? {
          customerName: String(
            row.customer_name ??
              db.prepare('SELECT name FROM customers WHERE id=?').get(String(row.customer_id))?.name ??
              '',
          ),
          userName: String(
            row.user_name ??
              db.prepare('SELECT display_name FROM users WHERE id=?').get(String(row.user_id))
                ?.display_name ??
              '',
          ),
        }
      : {}),
  };
}
export function profile(db: AppDatabase, user: AuthenticatedUser): VodafoneProfile {
  const row = binding(db, user, false),
    rate = tierRate(db, user.organizationId, Number(row.price_tier));
  const account =
    row.status === 'active' ? customerAccount(db, String(row.customer_id), user.organizationId) : null;
  return {
    status: row.status as VodafoneProfile['status'],
    customerName: account?.name ?? null,
    balanceUnits: account?.currentBalanceUnits ?? null,
    customerVersion: account?.version ?? null,
    rateMicros: rate ? Number(rate.rate_micros) : null,
    rateVersion: rate ? Number(rate.version) : 0,
    rateQuote: quoteToken(user.id, Number(row.version), Number(row.price_tier), Number(rate?.version ?? 0)),
  };
}
export function listRequests(db: AppDatabase, user: AuthenticatedUser, url: URL) {
  const staff = user.accountType !== 'vodafone_customer';
  if (staff) admin(user);
  else binding(db, user);
  const before = url.searchParams.get('before'),
    kind = url.searchParams.get('kind'),
    from = url.searchParams.get('from'),
    to = url.searchParams.get('to');
  if (
    (before !== null && !/^[1-9]\d{0,14}$/.test(before)) ||
    (kind !== null && !['transfer', 'payment'].includes(kind)) ||
    (from !== null && !/^\d{4}-\d{2}-\d{2}$/.test(from)) ||
    (to !== null && !/^\d{4}-\d{2}-\d{2}$/.test(to)) ||
    (from !== null && to !== null && from > to)
  )
    throw badRequest('VF_FILTER', 'مرشح غير صالح.');
  const dayBound = (date: string, next: boolean) => {
    const [year, month, day] = date.split('-').map(Number);
    if (new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) !== date)
      throw badRequest('VF_FILTER', 'تاريخ غير صالح.');
    const utc = Date.UTC(year, month - 1, day + (next ? 1 : 0), -2);
    return new Date(utc).toISOString();
  };
  const fromBound = from ? dayBound(from, false) : null;
  const toBound = to ? dayBound(to, true) : null;
  const rows = db
    .prepare(
      `SELECT r.*,r.rowid AS cursor,c.name AS customer_name,u.display_name AS user_name,
       EXISTS(SELECT 1 FROM vf_proofs p WHERE p.request_id=r.id) AS has_proof,
       (SELECT state FROM vf_dispatches d WHERE d.request_id=r.id) AS dispatch_state
       FROM vf_requests r JOIN customers c ON c.id=r.customer_id JOIN users u ON u.id=r.user_id
       WHERE r.organization_id=? ${staff ? '' : 'AND r.user_id=?'} AND (? IS NULL OR r.rowid<?) AND (? IS NULL OR r.kind=?)
       AND (? IS NULL OR r.created_at>=?) AND (? IS NULL OR r.created_at<?)
       ORDER BY r.rowid DESC LIMIT 51`,
    )
    .all(user.organizationId, ...(staff ? [] : [user.id]), before, before, kind, kind,
      fromBound, fromBound, toBound, toBound);
  const visible = rows.slice(0, 50);
  const last = visible.at(-1);
  // The activity register is sorted by creation, but an old order can complete today.
  const recentCompletions = !staff && !before && !from && !to && kind === 'transfer'
    ? db.prepare(`SELECT r.id, r.kind, r.status, r.updated_at AS updatedAt FROM vf_requests r
        WHERE r.organization_id=? AND r.user_id=? AND r.kind='transfer' AND r.status='completed' AND r.updated_at>=?
        ORDER BY r.updated_at DESC, r.rowid DESC LIMIT 50`)
      .all(user.organizationId, user.id, new Date(Date.now() - 7 * 86400000).toISOString())
    : undefined;
  return {
    items: visible.map((row) => projectRequest(db, row, staff)),
    nextCursor: rows.length > 50 && last ? String(last.cursor) : null,
    ...(recentCompletions ? { recentCompletions } : {}),
  };
}
