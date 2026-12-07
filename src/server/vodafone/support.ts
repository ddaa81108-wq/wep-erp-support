import { createHash } from 'node:crypto';
import type { AppDatabase } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { forbidden, notFound, badRequest, conflict } from '../http/errors.ts';
import { customerAccount } from '../domain/customerAccountRepository.ts';
import { normalizeVodafoneSender } from '../../shared/vodafoneSender.ts';
import { recipientDigits, isVodafoneRecipient } from '../../shared/vodafoneRecipient.ts';
export type Row = Record<string, unknown>;
export const hash = (value: unknown) =>
  createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex');
export function requestKey(value: unknown) {
  if (typeof value !== 'string' || !/^[\w:-]{8,120}$/.test(value))
    throw badRequest('VF_REQUEST_KEY', 'معرّف الطلب غير صالح.');
  return value;
}
export function admin(user: AuthenticatedUser) {
  if (user.role !== 'admin' || user.accountType === 'vodafone_customer') throw forbidden('vodafone.admin');
}
export function binding(db: AppDatabase, user: AuthenticatedUser, active = true) {
  if (user.accountType !== 'vodafone_customer') throw forbidden('vodafone.customer');
  const row = db
    .prepare('SELECT * FROM vf_accounts WHERE user_id=? AND organization_id=?')
    .get(user.id, user.organizationId);
  if (!row || row.status === 'disabled' || (active && row.status !== 'active'))
    throw forbidden('vodafone.account.active');
  if (active) customerAccount(db, String(row.customer_id), user.organizationId);
  return row;
}
export function requestRow(db: AppDatabase, user: AuthenticatedUser, id: string) {
  const row = db
    .prepare('SELECT * FROM vf_requests WHERE id=? AND organization_id=?')
    .get(id, user.organizationId);
  if (!row || (user.accountType === 'vodafone_customer' && row.user_id !== user.id))
    throw notFound('vodafone-request');
  if (user.accountType === 'vodafone_customer') binding(db, user);
  else admin(user);
  return row;
}
export function expected(row: Row, input: Record<string, unknown>) {
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion !== row.version)
    throw conflict('VF_VERSION_CONFLICT', 'تغير الطلب أو الحساب؛ حدّثه قبل المتابعة.');
}
export function phoneNumber(value: unknown) {
  const phone = String(value ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/[\s-]/g, '')
    .replace(/^\+?20/, '0');
  if (!/^01[0125]\d{8}$/.test(phone))
    throw badRequest('VF_PHONE', 'أدخل رقم محفظة مصريًا صحيحًا من 11 رقمًا.');
  return phone;
}
export function recipientNumber(value: unknown) {
  if (!isVodafoneRecipient(value))
    throw badRequest('VF_PHONE', 'رقم المستلم يجب أن يكون 11 رقمًا ويبدأ بـ010 أو 011 أو 012 أو 015 فقط.');
  return recipientDigits(value);
}
export function senderNumber(value: unknown) {
  const sender = normalizeVodafoneSender(value);
  if (!sender) throw badRequest('VF_SENDER', 'أدخل رقم المرسل المصري كاملًا أو آخر أربعة أرقام.');
  return sender;
}
