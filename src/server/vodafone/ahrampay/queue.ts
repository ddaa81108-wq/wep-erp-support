import type { AppDatabase } from '../../db/database.ts';
import { inImmediateTransaction, nowIso } from '../../db/database.ts';
import type { AuthenticatedUser } from '../../security/sessions.ts';
import { badRequest, conflict } from '../../http/errors.ts';
import { admin, requestRow, requestKey } from '../support.ts';
import { prepareDispatch } from '../executors.ts';
import { audit, emitEvent } from '../../domain/customerTransactionSupport.ts';
import { settleAhramPay } from './settle.ts';
import type { ProviderResult } from './adapter.ts';

export function approveAhramPayAmount(db: AppDatabase, user: AuthenticatedUser, id: string, input: Record<string, unknown>) {
  admin(user);
  if (!user.isOwner) throw badRequest('VF_PROVIDER_OWNER_REQUIRED', 'اعتماد فرق التنفيذ من صلاحية مالك المنظومة.');
  const row = requestRow(db, user, id);
  const job = db.prepare('SELECT * FROM vf_provider_jobs WHERE request_id=?').get(id);
  const result = job?.last_response_json ? JSON.parse(String(job.last_response_json)) as ProviderResult : null;
  if (!job || !result || job.invoice !== input.invoice || result.invoice !== input.invoice || result.amountEgp !== input.executedEgp ||
      !Number.isSafeInteger(input.originalEgp) || !Number.isSafeInteger(input.executedLyd))
    throw conflict('VF_PROVIDER_APPROVAL_MISMATCH', 'تعذر مطابقة الفاتورة والمبالغ مع نتيجة المزوّد المسجلة.');
  if (job.state === 'completed' && row.status === 'completed' && row.ledger_transaction_id &&
      row.egp_units === input.executedEgp && row.lyd_units === input.executedLyd) return [];
  if (row.version !== input.expectedVersion || result.amountEgp === row.egp_units)
    throw conflict('VF_PROVIDER_APPROVAL_MISMATCH', 'تغيرت بيانات الحوالة. راجعها قبل اعتماد الفرق.');
  return settleAhramPay(db, id, result, { actor: user, originalEgp: Number(input.originalEgp), executedLyd: Number(input.executedLyd) });
}
export function recheckAhramPay(
  db: AppDatabase,
  user: AuthenticatedUser,
  id: string,
  input: Record<string, unknown>,
  correlation: string,
) {
  admin(user);
  requestKey(input.requestId);
  return inImmediateTransaction(db, () => {
    const row = requestRow(db, user, id);
    const job = db.prepare('SELECT * FROM vf_provider_jobs WHERE request_id=?').get(id);
    if (!job?.invoice)
      throw conflict(
        'VF_PROVIDER_REFERENCE_REQUIRED',
        'لم يصل رقم فاتورة من المزوّد؛ يلزم التحقق معه دون إرسال تحويل جديد.',
      );
    if (job.state === 'completed' || job.state === 'rejected') return { events: [] as number[] };
    db.prepare(
      "UPDATE vf_provider_jobs SET state='waiting',next_at=0,message='',updated_at=? WHERE request_id=?",
    ).run(nowIso(), id);
    audit(db, user.id, user.organizationId, 'vodafone.provider.recheck', 'vf_request', id, correlation, {
      invoice: job.invoice,
    });
    return {
      events: [
        emitEvent(db, 'vodafone.changed', id, user.id, user.organizationId, { userId: String(row.user_id) }),
      ],
    };
  });
}
export function queueAhramPay(
  db: AppDatabase,
  user: AuthenticatedUser,
  id: string,
  input: Record<string, unknown>,
  correlation: string,
) {
  admin(user);
  requestKey(input.requestId);
  return inImmediateTransaction(db, () => {
    const row = requestRow(db, user, id);
    if (db.prepare('SELECT 1 FROM vf_provider_jobs WHERE request_id=?').get(id))
      return { events: [] as number[] };
    if (row.status !== 'pending')
      throw conflict('VF_PROVIDER_STATE', 'يُوجّه الطلب الجديد فقط؛ لا تُوجّه عملية بدأ تنفيذها يدويًا.');
    if (Number(row.egp_units) < 100 || Number(row.egp_units) > 50000)
      throw badRequest('VF_PROVIDER_AMOUNT', 'الأهرام يقبل من 100 إلى 50,000 جنيه للعملية.');
    const prepared = prepareDispatch(db, user, id, { ...input, providerKey: 'ahrampay' }, correlation);
    db.prepare('INSERT INTO vf_provider_jobs(request_id,actor_id,created_at,updated_at) VALUES(?,?,?,?)').run(
      id,
      user.id,
      nowIso(),
      nowIso(),
    );
    db.prepare("UPDATE vf_requests SET status='executing' WHERE id=?").run(id);
    return { events: prepared.events };
  });
}
