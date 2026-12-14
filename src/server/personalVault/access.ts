import { randomBytes } from 'node:crypto';
import { HttpError, forbidden, conflict } from '../http/errors.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { PersonalVaultStore } from './store.ts';
import { wrapPrivateKey, unwrapPrivateKey, sealPrivate, openPrivate } from './crypto.ts';
import { PersonalQuickAccess } from './quickAccess.ts';

export const PRIVATE_IDLE_MS = 120_000;
const ABSOLUTE_MS = 30 * 60_000;
export const personalScope = (user: AuthenticatedUser) => JSON.stringify([user.organizationId, user.id]);
type Grant = { scope: string; session: string; key: Buffer; touched: number; created: number; sessionAccess: boolean };
export function requirePersonalOwner(user: AuthenticatedUser) {
  if (user.role !== 'admin' || !user.isOwner) throw forbidden('personal.owner');
}
export function privatePassword(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.length < 8 ||
    value.length > 256 ||
    !/\p{L}/u.test(value) ||
    !/\d/.test(value)
  )
    throw new HttpError(
      400,
      'PRIVATE_PASSWORD_POLICY',
      'اختر كلمة مرور خاصة بين 8 و256 محرفًا، بها حروف وأرقام.',
    );
  return value;
}

export class PersonalVaultAccess {
  readonly quick: PersonalQuickAccess;
  private grants = new Map<string, Grant>();
  private checking = new Set<string>();
  private sweeper: ReturnType<typeof setInterval>;
  readonly store: PersonalVaultStore;
  private clock: () => number;
  private readonly sessionValid: (session: string) => boolean;
  constructor(
    store: PersonalVaultStore,
    clock = Date.now,
    sessionValid: (session: string) => boolean = () => true,
  ) {
    this.store = store;
    this.clock = clock;
    this.sessionValid = sessionValid;
    this.quick = new PersonalQuickAccess(sessionValid, clock);
    this.sweeper = setInterval(() => {
      for (const [token, grant] of this.grants) if (this.expired(grant)) this.lock(token);
      this.quick.prune();
    }, 15_000);
    this.sweeper.unref();
  }
  private expired(grant: Grant) {
    if (grant.sessionAccess) return !this.sessionValid(grant.session);
    return this.clock() - grant.touched >= PRIVATE_IDLE_MS || this.clock() - grant.created >= ABSOLUTE_MS;
  }
  owner(user: AuthenticatedUser) {
    requirePersonalOwner(user);
    return this.store.db.prepare('SELECT * FROM vault_owners WHERE scope=?').get(personalScope(user));
  }
  async check<T>(user: AuthenticatedUser, work: () => Promise<T>) {
    requirePersonalOwner(user);
    const scope = personalScope(user),
      now = this.clock();
    const failures = Number(
      this.store.db
        .prepare('SELECT COUNT(*) n FROM vault_failures WHERE scope=? AND at>?')
        .get(scope, now - 15 * 60_000)!.n,
    );
    if (failures >= 5) throw new HttpError(429, 'PRIVATE_RATE_LIMITED', 'محاولات كثيرة. انتظر 15 دقيقة.');
    if (this.checking.has(scope) || this.checking.size >= 2)
      throw conflict('PRIVATE_CHECK_BUSY', 'انتظر اكتمال التحقق الحالي.');
    this.checking.add(scope);
    try {
      return await work();
    } finally {
      this.checking.delete(scope);
    }
  }
  failure(user: AuthenticatedUser): never {
    this.store.db.prepare('DELETE FROM vault_failures WHERE at<?').run(this.clock() - 86400000);
    this.store.db
      .prepare('INSERT INTO vault_failures(scope,at) VALUES(?,?)')
      .run(personalScope(user), this.clock());
    throw new HttpError(403, 'PRIVATE_UNLOCK_FAILED', 'بيانات فتح المساحة غير صحيحة.');
  }
  private issue(user: AuthenticatedUser, key: Buffer, sessionAccess = false) {
    const scope = personalScope(user);
    for (const [token, grant] of this.grants)
      if (!sessionAccess && grant.scope === scope && grant.session === user.sessionTokenHash) this.lock(token);
    const token = randomBytes(32).toString('base64url'),
      now = this.clock();
    this.grants.set(token, { scope, session: user.sessionTokenHash, key, touched: now, created: now, sessionAccess });
    if (!sessionAccess) this.quick.enable(scope, user.sessionTokenHash, key);
    this.store.db.prepare('DELETE FROM vault_failures WHERE scope=?').run(scope);
    return { token, idleMs: PRIVATE_IDLE_MS };
  }
  hasSessionAccess(user: AuthenticatedUser) {
    requirePersonalOwner(user);
    return !!this.store.db.prepare('SELECT 1 FROM vault_owner_session_keys WHERE scope=?').get(personalScope(user));
  }
  async enableSessionAccess(user: AuthenticatedUser, token: unknown, serverKey: Buffer) {
    const grant = this.require(user, token);
    const box = sealPrivate(grant.key, serverKey, grant.scope + ':session');
    await this.store.write(() => {
      this.require(user, token);
      if (!this.sessionValid(user.sessionTokenHash)) throw forbidden('personal.owner');
      this.store.db.prepare(`INSERT INTO vault_owner_session_keys VALUES (?,?)
        ON CONFLICT(scope) DO UPDATE SET sealed_key=excluded.sealed_key`).run(grant.scope, box);
    });
    grant.sessionAccess = true;
    this.quick.revoke(grant.scope);
  }
  openSession(user: AuthenticatedUser, serverKey: Buffer) {
    requirePersonalOwner(user);
    const scope = personalScope(user);
    const row = this.store.db.prepare('SELECT sealed_key FROM vault_owner_session_keys WHERE scope=?').get(scope);
    if (!row) throw conflict('PRIVATE_SESSION_SETUP', 'أدخل كلمة القسم مرة واحدة لتفعيل الفتح بحساب المدير.');
    let key: Buffer;
    try {
      key = openPrivate(row.sealed_key as Uint8Array, serverKey, scope + ':session');
    } catch {
      throw conflict('PRIVATE_SESSION_SETUP', 'أدخل كلمة القسم لتفعيل الفتح على هذا السيرفر.');
    }
    return this.issue(user, key, true);
  }
  async setup(user: AuthenticatedUser, password: string) {
    if (this.owner(user)) throw conflict('PRIVATE_ALREADY_CONFIGURED', 'تم إعداد المساحة الخاصة بالفعل.');
    const scope = personalScope(user),
      key = randomBytes(32),
      recoveryKey = randomBytes(32).toString('base64url');
    try {
      const passwordBox = await wrapPrivateKey(key, privatePassword(password), scope + ':password');
      const recoveryBox = await wrapPrivateKey(key, recoveryKey, scope + ':recovery');
      await this.store.write(() =>
        this.store.db
          .prepare('INSERT INTO vault_owners(scope,password_box,recovery_box) VALUES(?,?,?)')
          .run(scope, passwordBox, recoveryBox),
      );
      return { ...this.issue(user, Buffer.from(key)), recoveryKey };
    } finally {
      key.fill(0);
    }
  }
  async unlock(user: AuthenticatedUser, password: string) {
    const row = this.owner(user);
    if (!row) throw conflict('PRIVATE_NOT_CONFIGURED', 'أعدّ كلمة المرور الخاصة أولًا.');
    let key: Buffer;
    try {
      key = await unwrapPrivateKey(String(row.password_box), password, personalScope(user) + ':password');
    } catch {
      return this.failure(user);
    }
    return this.issue(user, key);
  }
  async recover(user: AuthenticatedUser, recoveryKey: string, password: string) {
    const row = this.owner(user),
      scope = personalScope(user);
    let key: Buffer;
    try {
      key = await unwrapPrivateKey(String(row?.recovery_box ?? ''), recoveryKey, scope + ':recovery');
    } catch {
      return this.failure(user);
    }
    try {
      const nextRecovery = randomBytes(32).toString('base64url');
      const passwordBox = await wrapPrivateKey(key, privatePassword(password), scope + ':password');
      const recoveryBox = await wrapPrivateKey(key, nextRecovery, scope + ':recovery');
      await this.store.write(() =>
        this.store.db
          .prepare('UPDATE vault_owners SET password_box=?,recovery_box=? WHERE scope=?')
          .run(passwordBox, recoveryBox, scope),
      );
      for (const [token, grant] of this.grants) if (grant.scope === scope) this.lock(token);
      this.quick.revoke(scope);
      return { ...this.issue(user, Buffer.from(key)), recoveryKey: nextRecovery };
    } finally {
      key.fill(0);
    }
  }
  async changePassword(user: AuthenticatedUser, token: unknown, current: string, password: string) {
    const row = this.owner(user),
      scope = personalScope(user);
    privatePassword(password);
    this.require(user, token);
    let key: Buffer;
    try {
      key = await unwrapPrivateKey(String(row?.password_box ?? ''), current, scope + ':password');
    } catch {
      return this.failure(user);
    }
    try {
      const box = await wrapPrivateKey(key, password, scope + ':password');
      // Recheck after the asynchronous KDF: an expired/revoked grant cannot change credentials.
      this.require(user, token);
      await this.store.write(() => {
        this.require(user, token);
        this.store.db.prepare('UPDATE vault_owners SET password_box=? WHERE scope=?').run(box, scope);
        for (const [value, grant] of this.grants) if (grant.scope === scope) this.lock(value);
        this.quick.revoke(scope);
      });
      return { changed: true, backupReady: this.store.backupReady };
    } finally {
      key.fill(0);
    }
  }
  require(user: AuthenticatedUser, token: unknown) {
    requirePersonalOwner(user);
    const grant = typeof token === 'string' ? this.grants.get(token) : undefined;
    if (
      !grant ||
      this.expired(grant) ||
      grant.scope !== personalScope(user) ||
      grant.session !== user.sessionTokenHash
    ) {
      if (typeof token === 'string' && grant && this.expired(grant)) this.lock(token);
      throw new HttpError(423, 'PRIVATE_LOCKED', 'المساحة مقفلة. أدخل كلمة المرور الخاصة.');
    }
    grant.touched = this.clock();
    return grant;
  }
  lock(token: string) {
    this.grants.get(token)?.key.fill(0);
    this.grants.delete(token);
  }
  close() {
    clearInterval(this.sweeper);
    for (const token of this.grants.keys()) this.lock(token);
    this.quick.close();
  }
}
