import type { AppDatabase } from '../db/database.ts';
import { inImmediateTransaction, nowIso } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { badRequest, conflict } from '../http/errors.ts';
import { asPositiveWholeUnits } from '../domain/customerMoney.ts';
import { convertedWholeUnits } from '../../shared/moneyCalculation.ts';
import { audit, emitEvent } from '../domain/customerTransactionSupport.ts';
import { binding, expected, hash, recipientNumber, requestKey, requestRow } from './support.ts';
import { projectRequest } from './reads.ts';
import { assertTransferCooldown } from './transferCooldown.ts';

/** Amend the pending instruction only: never post to the financial ledger. */
export function amendTransfer(
  db: AppDatabase,
  user: AuthenticatedUser,
  id: string,
  input: Record<string, unknown>,
  correlation: string,
) {
  binding(db, user);
  if (
    Object.keys(input).some(
      (k) =>
        ![
          'requestId',
          'expectedVersion',
          'phone',
          'amountEgp',
          'amountLyd',
          'preserveAmount',
          'note',
        ].includes(k),
    )
  )
    throw badRequest('VF_FIELD_NOT_ALLOWED', 'بيانات التعديل تحتوي حقولًا غير مسموحة.');
  const key = requestKey(input.requestId),
    phone = recipientNumber(input.phone),
    egpInput = input.amountEgp !== undefined;
  if (egpInput && input.amountLyd !== undefined) throw badRequest('VF_AMOUNT_SOURCE', 'أرسل قيمة واحدة فقط.');
  const preserve = input.preserveAmount === true;
  if (input.preserveAmount !== undefined && input.preserveAmount !== true)
    throw badRequest('VF_AMOUNT_SOURCE', 'اختيار المبلغ غير صالح.');
  if (preserve && (input.amountEgp !== undefined || input.amountLyd !== undefined))
    throw badRequest('VF_AMOUNT_SOURCE', 'لا تجمع الاحتفاظ بالمبلغ وإعادة حسابه.');
  const amount = preserve
    ? null
    : asPositiveWholeUnits(
        egpInput ? input.amountEgp : input.amountLyd,
        egpInput ? 'amountEgp' : 'amountLyd',
      );
  const note = String(input.note ?? '')
      .trim()
      .slice(0, 500),
    signature = hash({
      action: 'edit',
      phone,
      amount,
      egpInput,
      preserve,
      note,
      expectedVersion: input.expectedVersion,
    });
  return inImmediateTransaction(db, () => {
    const row = requestRow(db, user, id);
    const old = db
      .prepare(
        'SELECT signature,result_json FROM vf_actions WHERE request_id=? AND actor_id=? AND request_key=?',
      )
      .get(id, user.id, key);
    if (old) {
      if (old.signature !== signature)
        throw conflict('VF_KEY_REUSED', 'استُخدم معرّف التعديل لبيانات مختلفة.');
      return { item: JSON.parse(String(old.result_json)), events: [] as number[] };
    }
    expected(row, input);
    if (
      row.kind !== 'transfer' ||
      row.status !== 'pending' ||
      db.prepare('SELECT 1 FROM vf_dispatches WHERE request_id=?').get(id)
    )
      throw conflict('VF_EDIT_CLOSED', 'بدأ تنفيذ الحوالة أو انتهت؛ لم يعد تعديلها متاحًا.');
    // Keep the original agreed rate. Later tier/rate changes never rewrite an existing quote.
    const keepAmounts = preserve || amount === Number(egpInput ? row.egp_units : row.lyd_units);
    const rate = Number(row.rate_micros),
      lyd = keepAmounts
        ? Number(row.lyd_units)
        : egpInput
          ? convertedWholeUnits(amount!, rate, 'divide', 'floor')
          : amount;
    const egp = keepAmounts
      ? Number(row.egp_units)
      : egpInput
        ? amount
        : convertedWholeUnits(amount!, rate, 'multiply', 'floor');
    if (!lyd || !egp || !Number.isSafeInteger(egp))
      throw badRequest('VF_AMOUNT', 'قيمة التحويل خارج النطاق أو أقل من دينار كامل.');
    asPositiveWholeUnits(lyd, 'amountLyd');
    const changedDestination = phone !== row.phone || egp !== Number(row.egp_units);
    if (changedDestination)
      assertTransferCooldown(db, user.organizationId, String(row.customer_id), phone, egp, Date.now(), id);
    const now = nowIso();
    db.prepare(
      'UPDATE vf_requests SET phone=?,lyd_units=?,egp_units=?,note=?,version=version+1,updated_at=? WHERE id=?',
    ).run(phone, lyd, egp, note, now, id);
    if (changedDestination)
      db.prepare(
        'INSERT INTO vf_transfer_attempts(request_id,organization_id,customer_id,phone,egp_units,created_at) VALUES(?,?,?,?,?,?)',
      ).run(id, user.organizationId, String(row.customer_id), phone, egp, now);
    const item = projectRequest(db, requestRow(db, user, id));
    db.prepare(
      'INSERT INTO vf_actions(request_id,actor_id,request_key,signature,result_json) VALUES(?,?,?,?,?)',
    ).run(id, user.id, key, signature, JSON.stringify(item));
    audit(db, user.id, user.organizationId, 'vodafone.request.edit', 'vf_request', id, correlation, {
      before: { phone: row.phone, amountLyd: row.lyd_units, amountEgp: row.egp_units, note: row.note },
      after: { phone, amountLyd: lyd, amountEgp: egp, note },
    });
    return {
      item,
      events: [emitEvent(db, 'vodafone.changed', id, user.id, user.organizationId, { userId: user.id })],
    };
  });
}
