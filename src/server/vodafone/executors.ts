import type { AppDatabase } from '../db/database.ts';
import { inImmediateTransaction, nowIso } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { badRequest, conflict } from '../http/errors.ts';
import { admin, expected, requestKey, requestRow } from './support.ts';
import { audit, emitEvent } from '../domain/customerTransactionSupport.ts';
import type { VodafoneExecutorPayload } from '../../shared/vodafone.ts';
/** A provider-specific implementation requires its official contract, authentication,
 * signature verification and status lookup. No arbitrary URLs or outbound calls here. */
export interface VodafoneExecutorAdapter {
  readonly key: string;
  submit(
    payload: VodafoneExecutorPayload,
  ): Promise<{ state: 'confirmed' | 'rejected' | 'unknown'; reference?: string }>;
  lookup(
    idempotencyKey: string,
  ): Promise<{ state: 'confirmed' | 'rejected' | 'unknown'; reference?: string }>;
}
export function prepareDispatch(
  db: AppDatabase,
  user: AuthenticatedUser,
  id: string,
  input: Record<string, unknown>,
  correlation: string,
) {
  admin(user);
  requestKey(input.requestId);
  const provider = String(input.providerKey ?? '').trim();
  if (!/^[a-z0-9][a-z0-9_-]{1,49}$/.test(provider))
    throw badRequest('VF_EXECUTOR', 'اكتب رمزًا إنجليزيًا للمنفّذ، دون رابط أو مفتاح سري.');
  return inImmediateTransaction(db, () => {
    const row = requestRow(db, user, id),
      old = db.prepare('SELECT * FROM vf_dispatches WHERE request_id=?').get(id);
    if (old) {
      if (old.provider_key !== provider)
        throw conflict('VF_EXECUTOR_FIXED', 'الطلب مجهّز لمنفّذ آخر؛ لا يُعاد توجيهه تلقائيًا.');
      return {
        payload: JSON.parse(String(old.payload_json)) as VodafoneExecutorPayload,
        state: String(old.state),
        events: [] as number[],
        sent: false as const,
      };
    }
    expected(row, input);
    if (row.kind !== 'transfer' || !['pending', 'executing'].includes(String(row.status)))
      throw conflict('VF_EXECUTOR_STATE', 'يُجهّز التحويل المفتوح فقط.');
    const payload: VodafoneExecutorPayload = {
      externalReference: id,
      idempotencyKey: 'vf-exec:' + id,
      recipientPhone: String(row.phone),
      amountEgp: String(row.egp_units),
      currency: 'EGP',
    };
    db.prepare("INSERT INTO vf_dispatches VALUES(?,?,?,?,?,'prepared',?)").run(
      id,
      user.organizationId,
      provider,
      payload.idempotencyKey,
      JSON.stringify(payload),
      nowIso(),
    );
    db.prepare('UPDATE vf_requests SET version=version+1,updated_at=? WHERE id=?').run(nowIso(), id);
    audit(db, user.id, user.organizationId, 'vodafone.dispatch.prepare', 'vf_request', id, correlation, {
      providerKey: provider,
      sent: false,
    });
    return {
      payload,
      state: 'prepared',
      sent: false as const,
      events: [
        emitEvent(db, 'vodafone.changed', id, user.id, user.organizationId, { userId: String(row.user_id) }),
      ],
    };
  });
}
