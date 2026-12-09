import type { AppDatabase } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { conflict } from '../http/errors.ts';
import type { VodafoneReceipt } from '../../shared/vodafone.ts';
import { requestRow } from './support.ts';
/** Read-only result of an already-decided request. Never substitutes for executor evidence. */
export function resultReceipt(db: AppDatabase, user: AuthenticatedUser, id: string): VodafoneReceipt {
  const row = requestRow(db, user, id);
  if (row.kind !== 'transfer' || !['completed', 'cancelled'].includes(String(row.status)))
    throw conflict('VF_RESULT_PENDING', 'صورة النتيجة متاحة بعد اكتمال التحويل أو إلغائه فقط.');
  const job = db
    .prepare("SELECT result_json FROM vf_provider_jobs WHERE request_id=? AND state='completed'")
    .get(id);
  return {
    ...(job && row.status === 'completed' ? { senders: JSON.parse(String(job.result_json)).senders } : {}),
    id,
    status: row.status as VodafoneReceipt['status'],
    recipientPhone: String(row.phone),
    amountEgp: Number(row.egp_units),
    amountLyd: Number(row.lyd_units),
    senderPhone: row.status === 'completed' ? String(row.sender_phone) || null : null,
    completedAt: String(row.updated_at),
    reason: row.status === 'cancelled' ? String(row.reason) : '',
  };
}
