import { randomBytes, randomUUID } from 'node:crypto';
import type { AppDatabase } from '../db/database.ts';
import { inImmediateTransaction, nowIso } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { hashPassword } from '../security/password.ts';
import { newPasswordField, textField } from '../http/fields.ts';
import { badRequest, conflict, notFound } from '../http/errors.ts';
import { customerAccount } from '../domain/customerAccountRepository.ts';
import { audit, emitEvent } from '../domain/customerTransactionSupport.ts';
import { priceTier } from './pricing.ts';
import { admin, expected, hash } from './support.ts';
export function inviteClient(
  db: AppDatabase,
  user: AuthenticatedUser,
  input: Record<string, unknown>,
  correlation: string,
) {
  admin(user);
  const id = String(input.customerId ?? ''),
    account = customerAccount(db, id, user.organizationId);
  if (account.systemLinkKey) throw badRequest('VF_CARD', 'هذا الكارت لا يقبل ربط عميل تحويل.');
  return inImmediateTransaction(db, () => {
    if (
      db.prepare("SELECT 1 FROM vf_accounts WHERE customer_id=? AND status IN ('pending','active')").get(id)
    )
      throw conflict('VF_ALREADY_LINKED', 'هذا الكارت مرتبط بحساب عميل بالفعل.');
    const token = randomBytes(32).toString('base64url'),
      inviteId = randomUUID(),
      now = nowIso();
    db.prepare(
      'UPDATE vf_invites SET revoked_at=? WHERE customer_id=? AND claimed_by IS NULL AND revoked_at IS NULL',
    ).run(now, id);
    db.prepare(
      'INSERT INTO vf_invites(id,token_hash,organization_id,branch_id,customer_id,expires_at,created_at) VALUES(?,?,?,?,?,?,?)',
    ).run(
      inviteId,
      hash(token),
      user.organizationId,
      user.homeBranchId,
      id,
      new Date(Date.now() + 7 * 86400000).toISOString(),
      now,
    );
    audit(db, user.id, user.organizationId, 'vodafone.invite', 'vf_invite', inviteId, correlation, {
      customerId: id,
    });
    return { token, expiresAt: new Date(Date.now() + 7 * 86400000).toISOString() };
  });
}
export async function registerClient(db: AppDatabase, input: Record<string, unknown>, correlation: string) {
  const token = String(input.invite ?? '');
  const find = () =>
    db
      .prepare(
        'SELECT * FROM vf_invites WHERE token_hash=? AND revoked_at IS NULL AND claimed_by IS NULL AND expires_at>?',
      )
      .get(hash(token), nowIso());
  const invite = find();
  if (!/^[\w-]{43}$/.test(token) || !invite)
    throw badRequest('VF_INVITE', 'رابط الدعوة غير صالح أو انتهت صلاحيته.');
  const username = textField(input.username, 'username', 3, 80).toLowerCase();
  if (!/^[a-z0-9._-]{3,80}$/.test(username))
    throw badRequest('VF_USERNAME', 'استخدم حروفًا إنجليزية وأرقامًا لاسم الدخول.');
  const name = textField(input.displayName, 'displayName', 2, 120),
    password = newPasswordField(input.password, 'password');
  if (password !== input.confirmPassword)
    throw badRequest('VF_PASSWORD_CONFIRM', 'كلمتا المرور غير متطابقتين.');
  const passwordHash = await hashPassword(password);
  return inImmediateTransaction(db, () => {
    const current = find();
    if (!current) throw conflict('VF_INVITE', 'الدعوة استُخدمت أو انتهت.');
    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username))
      throw conflict('VF_USERNAME_TAKEN', 'اسم الدخول غير متاح.');
    customerAccount(db, String(current.customer_id), String(current.organization_id));
    const id = randomUUID(),
      now = nowIso();
    db.prepare(
      "INSERT INTO users(id,username,display_name,password_hash,role,organization_id,home_branch_id,account_type,created_at,updated_at) VALUES(?,?,?,?,'employee',?,?,'vodafone_customer',?,?)",
    ).run(
      id,
      username,
      name,
      passwordHash,
      String(current.organization_id),
      String(current.branch_id),
      now,
      now,
    );
    db.prepare(
      "INSERT INTO vf_accounts(user_id,organization_id,customer_id,status,created_at) VALUES(?,?,?,'pending',?)",
    ).run(id, String(current.organization_id), String(current.customer_id), now);
    db.prepare('UPDATE vf_invites SET claimed_by=? WHERE id=?').run(id, String(current.id));
    audit(db, id, String(current.organization_id), 'vodafone.register', 'user', id, correlation, {});
    const event = emitEvent(db, 'vodafone.changed', id, id, String(current.organization_id), { userId: id });
    return { userId: id, events: [event] };
  });
}
export function decideAccount(
  db: AppDatabase,
  user: AuthenticatedUser,
  id: string,
  input: Record<string, unknown>,
  correlation: string,
) {
  admin(user);
  return inImmediateTransaction(db, () => {
    const row = db
      .prepare('SELECT * FROM vf_accounts WHERE user_id=? AND organization_id=?')
      .get(id, user.organizationId);
    if (!row) throw notFound('vf-account');
    expected(row, input);
    if (input.action === 'price-tier') {
      const tier = priceTier(input.priceTier);
      db.prepare('UPDATE vf_accounts SET price_tier=?,version=version+1 WHERE user_id=?').run(tier, id);
      audit(db, user.id, user.organizationId, 'vodafone.account.price-tier', 'user', id, correlation, {
        tier,
      });
      return {
        status: String(row.status),
        events: [emitEvent(db, 'vodafone.changed', id, user.id, user.organizationId, { userId: id })],
      };
    }
    if (input.action !== 'approve' && input.action !== 'disable')
      throw badRequest('VF_ACTION', 'الإجراء غير صالح.');
    if (input.action === 'approve' && row.status !== 'pending')
      throw conflict('VF_ACCOUNT_STATE', 'الحساب ليس بانتظار الاعتماد.');
    customerAccount(db, String(row.customer_id), user.organizationId);
    const status = input.action === 'approve' ? 'active' : 'disabled';
    db.prepare('UPDATE vf_accounts SET status=?,version=version+1,approved_at=? WHERE user_id=?').run(
      status,
      nowIso(),
      id,
    );
    if (status === 'disabled')
      db.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(nowIso(), id);
    audit(
      db,
      user.id,
      user.organizationId,
      'vodafone.account.' + String(input.action),
      'user',
      id,
      correlation,
      {},
    );
    return {
      status,
      events: [emitEvent(db, 'vodafone.changed', id, user.id, user.organizationId, { userId: id })],
    };
  });
}
