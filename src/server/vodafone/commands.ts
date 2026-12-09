import { randomUUID } from 'node:crypto';
import type { AppDatabase } from '../db/database.ts';
import { inImmediateTransaction, nowIso } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { badRequest, conflict } from '../http/errors.ts';
import { asPositiveWholeUnits } from '../domain/customerMoney.ts';
import { convertedWholeUnits } from '../../shared/moneyCalculation.ts';
import { customerAccount } from '../domain/customerAccountRepository.ts';
import { addCustomerTransaction } from '../domain/customerTransactions.ts';
import { audit, emitEvent } from '../domain/customerTransactionSupport.ts';
import { VF_REASONS } from '../../shared/vodafone.ts';
import { linkDepositCollection, depositCollections } from './depositCollections.ts';
import {
  admin,
  binding,
  expected,
  hash,
  recipientNumber,
  requestKey,
  requestRow,
  senderNumber,
} from './support.ts';
import { projectRequest } from './reads.ts';
import { proofImage } from './proofs.ts';
import { saveTierRate, tierRate, quoteToken } from './pricing.ts';
import { assertTransferCooldown } from './transferCooldown.ts';
export const setRate = saveTierRate;
export function submitRequest(
  db: AppDatabase,
  user: AuthenticatedUser,
  input: Record<string, unknown>,
  correlation: string,
) {
  const allowed = new Set([
    'requestId',
    'kind',
    'phone',
    'amountLyd',
    'amountEgp',
    'rateVersion',
    'rateQuote',
    'note',
  ]);
  if (Object.keys(input).some((key) => !allowed.has(key)))
    throw badRequest('VF_FIELD_NOT_ALLOWED', 'الطلب يحتوي حقولًا غير مسموحة.');
  const key = requestKey(input.requestId),
    kind = input.kind;
  if (kind !== 'transfer' && kind !== 'payment') throw badRequest('VF_KIND', 'نوع الطلب غير صالح.');
  const egpInput = input.amountEgp !== undefined;
  if (egpInput && (kind !== 'transfer' || input.amountLyd !== undefined))
    throw badRequest('VF_AMOUNT_SOURCE', 'أرسل قيمة واحدة فقط للتحويل.');
  const enteredAmount = asPositiveWholeUnits(
      egpInput ? input.amountEgp : input.amountLyd,
      egpInput ? 'amountEgp' : 'amountLyd',
    ),
    phone = kind === 'transfer' ? recipientNumber(input.phone) : '',
    note = String(input.note ?? '')
      .trim()
      .slice(0, 500);
  const signature = hash({
    kind,
    amount: enteredAmount,
    ...(egpInput ? { amountSource: 'EGP' } : {}),
    ...(input.rateQuote ? { rateQuote: input.rateQuote } : {}),
    phone,
    note,
    rateVersion: kind === 'transfer' ? input.rateVersion : 0,
  });
  return inImmediateTransaction(db, () => {
    const linked = binding(db, user),
      old = db.prepare('SELECT * FROM vf_requests WHERE user_id=? AND request_key=?').get(user.id, key);
    if (old) {
      if (old.signature !== signature) throw conflict('VF_KEY_REUSED', 'استُخدم معرّف الطلب لمحتوى مختلف.');
      return { item: projectRequest(db, old), events: [] as number[] };
    }
    if (
      Number(
        db
          .prepare("SELECT COUNT(*) n FROM vf_requests WHERE user_id=? AND status IN ('pending','executing')")
          .get(user.id)!.n,
      ) >= 50
    )
      throw conflict('VF_PENDING_LIMIT', 'لديك طلبات كثيرة قيد المراجعة؛ انتظر اعتمادها.');
    const tier = Number(linked.price_tier),
      rate = tierRate(db, user.organizationId, tier);
    const quote = quoteToken(user.id, Number(linked.version), tier, Number(rate?.version ?? 0));
    if (
      kind === 'transfer' &&
      (!rate ||
        input.rateVersion !== rate.version ||
        (input.rateQuote !== undefined ? input.rateQuote !== quote : tier !== 1))
    )
      throw conflict('VF_RATE_CHANGED', 'السعر غير معتمد أو تغير؛ حدّث السعر وراجعه قبل الإرسال.');
    const amount = egpInput
      ? convertedWholeUnits(enteredAmount, Number(rate!.rate_micros), 'divide', 'floor')
      : enteredAmount;
    const egp =
      kind === 'transfer'
        ? egpInput
          ? enteredAmount
          : convertedWholeUnits(enteredAmount, Number(rate!.rate_micros), 'multiply', 'floor')
        : null;
    if (!amount || !Number.isSafeInteger(amount))
      throw badRequest('VF_AMOUNT', 'قيمة الدينار بعد التحويل يجب أن تكون وحدة كاملة واحدة على الأقل.');
    asPositiveWholeUnits(amount, 'amountLyd');
    if (kind === 'transfer' && (!egp || !Number.isSafeInteger(egp)))
      throw badRequest('VF_AMOUNT', 'مقابل التحويل خارج النطاق المسموح.');
    if (kind === 'transfer')
      assertTransferCooldown(db, user.organizationId, String(linked.customer_id), phone, egp!);
    const id = randomUUID(),
      now = nowIso();
    db.prepare(
      'INSERT INTO vf_requests(id,organization_id,user_id,customer_id,kind,phone,lyd_units,egp_units,rate_micros,request_key,signature,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    ).run(
      id,
      user.organizationId,
      user.id,
      String(linked.customer_id),
      kind,
      phone,
      amount,
      egp,
      kind === 'transfer' ? Number(rate!.rate_micros) : null,
      key,
      signature,
      note,
      now,
      now,
    );
    if (kind === 'transfer')
      db.prepare(
        'INSERT INTO vf_transfer_attempts(request_id,organization_id,customer_id,phone,egp_units,created_at) VALUES(?,?,?,?,?,?)',
      ).run(id, user.organizationId, String(linked.customer_id), phone, egp, now);
    audit(db, user.id, user.organizationId, 'vodafone.request.create', 'vf_request', id, correlation, {
      kind,
    });
    return {
      item: projectRequest(db, requestRow(db, user, id)),
      events: [emitEvent(db, 'vodafone.changed', id, user.id, user.organizationId, { userId: user.id })],
    };
  });
}
export function decideRequest(
  db: AppDatabase,
  user: AuthenticatedUser,
  id: string,
  input: Record<string, unknown>,
  correlation: string,
) {
  admin(user);
  const key = requestKey(input.requestId),
    action = String(input.action),
    image =
      action === 'complete' && input.proof !== undefined && input.proof !== ''
        ? proofImage(input.proof)
        : null;
  const sender = action === 'complete' ? senderNumber(input.senderPhone) : '';
  const reason = String(action === 'cancel' || action === 'reject' ? (input.reason ?? '') : '')
    .trim()
    .slice(0, 500);
  const signature = hash({
    action,
    expectedVersion: input.expectedVersion,
    reason,
    proof: image?.sha256 ?? null,
    sender,
    confirmCash: input.confirmCash === true,
    confirmExecution: input.confirmExecution === true,
    paymentSource: input.paymentSource ?? 'direct',
    collectionId: input.collectionId ?? null,
    collectionKind: input.collectionKind ?? null,
    confirmIndependent: input.confirmIndependent === true,
  });
  return inImmediateTransaction(db, () => {
    const row = requestRow(db, user, id),
      old = db
        .prepare('SELECT * FROM vf_actions WHERE request_id=? AND actor_id=? AND request_key=?')
        .get(id, user.id, key);
    if (old) {
      if (old.signature !== signature) throw conflict('VF_KEY_REUSED', 'استُخدم معرّف القرار لمحتوى مختلف.');
      return { item: JSON.parse(String(old.result_json)), events: [] as number[] };
    }
    if (db.prepare('SELECT 1 FROM vf_provider_jobs WHERE request_id=?').get(id))
      throw conflict(
        'VF_PROVIDER_LOCKED',
        'العملية موجهة للمزوّد؛ تُتابع نتيجتها آليًا ولا تُلغى أو تُنفذ يدويًا.',
      );
    expected(row, input);
    if (!['pending', 'executing'].includes(String(row.status)))
      throw conflict('VF_FINAL', 'الطلب منتهٍ ولا يقبل تسجيلًا آخر.');
    let status: string,
      transactionId: string | null = null;
    const events: number[] = [];
    if (action === 'start' && row.kind === 'transfer' && row.status === 'pending') status = 'executing';
    else if (
      (action === 'cancel' && row.kind === 'transfer') ||
      (action === 'reject' && row.kind === 'payment')
    ) {
      if (
        !reason ||
        (row.kind === 'transfer' &&
          !(
            VF_REASONS.some((item) => item !== 'سبب آخر' && reason === item) ||
            (reason.startsWith('سبب آخر: ') && reason.slice('سبب آخر: '.length).trim().length > 0)
          ))
      )
        throw badRequest('VF_REASON', 'اختر سببًا واضحًا للإلغاء أو الرفض.');
      status = action === 'cancel' ? 'cancelled' : 'rejected';
    } else if (
      (action === 'complete' && row.kind === 'transfer') ||
      (action === 'approve' && row.kind === 'payment')
    ) {
      if (action === 'complete' && input.confirmExecution !== true)
        throw badRequest('VF_CONFIRM', 'أكد تنفيذ التحويل أولًا.');
      if (action === 'approve' && input.confirmCash !== true)
        throw badRequest('VF_CONFIRM', 'أكد استلام النقدية بالدينار الليبي أولًا.');
      if (action === 'approve' && input.paymentSource === 'collection') {
        const linked = linkDepositCollection(db, user, row, input, correlation);
        transactionId = linked.transactionId;
        events.push(...linked.events);
      } else {
        if (
          action === 'approve' &&
          depositCollections(db, user, id).items.length &&
          input.confirmIndependent !== true
        )
          throw conflict(
            'VF_COLLECTION_REVIEW_REQUIRED',
            'يوجد استلام موظف بنفس المبلغ؛ اربطه أو أكد أن هذه نقدية مستقلة جديدة.',
          );
        if (action === 'approve' && input.paymentSource !== undefined && input.paymentSource !== 'direct')
          throw badRequest('VF_PAYMENT_SOURCE', 'اختر طريقة استلام الإيداع.');
        const account = customerAccount(db, String(row.customer_id), user.organizationId);
        const result = addCustomerTransaction(
          db,
          user,
          account.id,
          {
            requestId: 'vf:' + id,
            expectedVersion: account.version,
            type: row.kind === 'transfer' ? 'debt' : 'payment',
            paymentMode:
              row.kind === 'payment' &&
              account.currentBalanceUnits > 0 &&
              Number(row.lyd_units) === account.currentBalanceUnits
                ? 'full'
                : 'partial',
            inputValue: Number(row.lyd_units),
            calculationMode: 'direct',
            date: nowIso(),
            note: `فودافون كاش — ${row.kind === 'transfer' ? 'تحويل' : 'سداد نقدي ليبي'} — ${id}`,
          },
          correlation,
        );
        transactionId = String((result.body.transaction as { id: string }).id);
        events.push(...(result.eventSequences ?? (result.eventSequence ? [result.eventSequence] : [])));
      }
      status = 'completed';
    } else throw badRequest('VF_ACTION', 'الإجراء غير مناسب لحالة الطلب.');
    if (image)
      db.prepare('INSERT INTO vf_proofs(request_id,mime,contents,sha256,created_at) VALUES(?,?,?,?,?)').run(
        id,
        image.mime,
        image.bytes,
        image.sha256,
        nowIso(),
      );
    db.prepare(
      'UPDATE vf_requests SET status=?,reason=?,version=version+1,ledger_transaction_id=?,sender_phone=?,updated_at=? WHERE id=?',
    ).run(status, reason, transactionId, sender, nowIso(), id);
    if (status === 'completed' || status === 'cancelled')
      db.prepare("UPDATE vf_dispatches SET state=? WHERE request_id=? AND state='prepared'").run(
        status === 'completed' ? 'finished' : 'cancelled',
        id,
      );
    audit(db, user.id, user.organizationId, 'vodafone.request.' + action, 'vf_request', id, correlation, {
      transactionId,
      ...(action === 'approve'
        ? {
            paymentSource: input.paymentSource ?? 'direct',
            collectionId: input.collectionId ?? null,
            collectionKind: input.collectionKind ?? null,
          }
        : {}),
      ...(action === 'complete' ? { proofProvided: !!image, executionConfirmed: true } : {}),
    });
    const item = projectRequest(db, requestRow(db, user, id), true);
    db.prepare('INSERT INTO vf_actions VALUES(?,?,?,?,?)').run(
      id,
      user.id,
      key,
      signature,
      JSON.stringify(item),
    );
    events.push(
      emitEvent(db, 'vodafone.changed', id, user.id, user.organizationId, { userId: String(row.user_id) }),
    );
    return { item, events };
  });
}
