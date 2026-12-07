import { randomUUID, scrypt } from 'node:crypto';
import type { AppDatabase } from '../db/database.ts';
import { inImmediateTransaction, nowIso } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { hashPassword } from '../security/password.ts';
import { newPasswordField, textField } from '../http/fields.ts';
import { badRequest, conflict } from '../http/errors.ts';
import { customerAccount } from '../domain/customerAccountRepository.ts';
import {
  audit,
  emitEvent,
  readIdempotent,
  rememberIdempotent,
} from '../domain/customerTransactionSupport.ts';
import { saveInitialCredential } from './initialCredential.ts';
import { priceTier } from './pricing.ts';
import { admin, requestKey } from './support.ts';
export async function createClientAccount(
  db: AppDatabase,
  actor: AuthenticatedUser,
  input: Record<string, unknown>,
  correlation: string,
) {
  admin(actor);
  const key = requestKey(input.requestId),
    login = textField(input.username ?? input.email, 'username', 3, 80).toLocaleLowerCase('en'),
    name = textField(input.displayName, 'displayName', 2, 120),
    customerId = String(input.customerId ?? '');
  if (
    Object.keys(input).some(
      (k) =>
        ![
          'requestId',
          'email',
          'username',
          'displayName',
          'customerId',
          'temporaryPassword',
          'priceTier',
        ].includes(k),
    )
  )
    throw badRequest('VF_FIELD_NOT_ALLOWED', 'بيانات الحساب تحتوي حقولًا غير مسموحة.');
  if (
    input.username !== undefined &&
    input.email !== undefined &&
    String(input.username).trim().toLocaleLowerCase('en') !==
      String(input.email).trim().toLocaleLowerCase('en')
  )
    throw badRequest('VF_USERNAME', 'أرسل اسم دخول واحدًا فقط.');
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._@+-]{2,79}$/u.test(login))
    throw badRequest(
      'VF_USERNAME',
      'اسم الدخول من 3 إلى 80 حرفًا أو رقمًا، دون مسافات. لا يشترط بريدًا إلكترونيًا.',
    );
  const address = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login) ? login : null;
  const password = newPasswordField(input.temporaryPassword, 'temporaryPassword');
  customerAccount(db, customerId, actor.organizationId);
  // Slow, request-salted credential fingerprint; never retain a cheap password hash.
  const passwordProof = await new Promise<string>((resolve, reject) =>
    scrypt(
      password,
      'vf-create:' + actor.id + ':' + key,
      32,
      { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, value) => (error ? reject(error) : resolve(value.toString('hex'))),
    ),
  );
  const tier = priceTier(input.priceTier);
  const fingerprint = { email: login, name, customerId, passwordProof, tier },
    scope = 'vodafone:account:create';
  const passwordHash = await hashPassword(password);
  return inImmediateTransaction(db, () => {
    const old = readIdempotent(db, actor.id, scope, key, fingerprint);
    if (old) return { account: old.body, events: [] as number[] };
    const card = customerAccount(db, customerId, actor.organizationId);
    if (card.systemLinkKey) throw badRequest('VF_CARD', 'هذا الكارت لا يقبل ربط عميل تحويل.');
    if (
      db
        .prepare("SELECT 1 FROM vf_accounts WHERE customer_id=? AND status IN ('pending','active')")
        .get(customerId)
    )
      throw conflict('VF_ALREADY_LINKED', 'هذا الكارت مرتبط بحساب عميل بالفعل.');
    if (
      db
        .prepare('SELECT 1 FROM users WHERE username=? COLLATE NOCASE OR email=? COLLATE NOCASE')
        .get(login, login)
    )
      throw conflict('VF_EMAIL_USED', 'اسم الدخول مستخدم لحساب آخر.');
    const id = randomUUID(),
      now = nowIso();
    db.prepare(
      "INSERT INTO users(id,username,email,display_name,password_hash,role,account_type,must_change_password,organization_id,home_branch_id,created_at,updated_at) VALUES(?,?,?,?,?,'employee','vodafone_customer',1,?,?,?,?)",
    ).run(id, login, address, name, passwordHash, actor.organizationId, actor.homeBranchId, now, now);
    db.prepare(
      "INSERT INTO vf_accounts(user_id,organization_id,customer_id,status,created_at,approved_at,price_tier) VALUES(?,?,?,'active',?,?,?)",
    ).run(id, actor.organizationId, customerId, now, now, tier);
    db.prepare(
      'UPDATE vf_invites SET revoked_at=? WHERE customer_id=? AND claimed_by IS NULL AND revoked_at IS NULL',
    ).run(now, customerId);
    saveInitialCredential(db, id, password);
    audit(db, actor.id, actor.organizationId, 'vodafone.account.create', 'user', id, correlation, {
      customerId,
    });
    const account = {
      id,
      username: login,
      email: address,
      displayName: name,
      status: 'active',
      mustChangePassword: true,
      priceTier: tier,
    };
    rememberIdempotent(db, actor.id, scope, key, { status: 201, body: account }, fingerprint);
    return {
      account,
      events: [emitEvent(db, 'vodafone.changed', id, actor.id, actor.organizationId, { userId: id })],
    };
  });
}
