import type { AppDatabase } from '../db/database.ts';
import { conflict } from '../http/errors.ts';

// Business policy is enforced inside the same write transaction as request creation.
// Bind to the financial customer, so replacing a login cannot reset the waiting period.
export function assertTransferCooldown(
  db: AppDatabase,
  organizationId: string,
  customerId: string,
  phone: string,
  amountEgp: number,
  now = Date.now(),
  excludeRequestId = '',
) {
  const rows = db
    .prepare(
      `SELECT created_at,egp_units FROM vf_transfer_attempts
    WHERE organization_id=? AND customer_id=? AND phone=? AND created_at>? AND request_id<>?
    ORDER BY created_at DESC`,
    )
    .all(organizationId, customerId, phone, new Date(now - 20 * 60000).toISOString(), excludeRequestId);
  let phoneUntil = 0,
    amountUntil = 0;
  for (const row of rows) {
    const at = Date.parse(String(row.created_at));
    phoneUntil = Math.max(phoneUntil, at + 10 * 60000);
    if (Number(row.egp_units) === amountEgp) amountUntil = Math.max(amountUntil, at + 20 * 60000);
  }
  const until = Math.max(phoneUntil, amountUntil);
  if (until <= now) return;
  const sameAmount = amountUntil > now,
    minutes = sameAmount ? 20 : 10;
  throw conflict(
    sameAmount ? 'VF_DUPLICATE_TRANSFER_COOLDOWN' : 'VF_RECIPIENT_COOLDOWN',
    sameAmount
      ? 'الرقم والقيمة متكرران. لا يمكن إتمام حوالة أخرى بنفس البيانات قبل مرور 20 دقيقة.'
      : 'رقم المستلم مكرر. لا يمكن إرسال حوالة أخرى إليه قبل مرور 10 دقائق، حتى لو اختلفت القيمة.',
    {
      recipientPhone: phone,
      amountEgp,
      waitingMinutes: minutes,
      retryAt: new Date(until).toISOString(),
      retryAfterSeconds: Math.ceil((until - now) / 1000),
      phoneWaitSeconds: Math.max(0, Math.ceil((phoneUntil - now) / 1000)),
      sameAmountWaitSeconds: Math.max(0, Math.ceil((amountUntil - now) / 1000)),
    },
  );
}
