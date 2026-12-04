import { HttpError, forbidden } from '../http/errors.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';

type WriteGrant = { scope: string; session: string; key: Buffer; created: number };
/** Session-bound write capability. Never accepted by snapshot/document/edit routes. */
export class PersonalQuickAccess {
  private grants = new Map<string, WriteGrant>();
  private valid: (session: string) => boolean;
  private clock: () => number;
  constructor(valid: (session: string) => boolean, clock: () => number) {
    this.valid = valid;
    this.clock = clock;
  }
  enable(scope: string, session: string, key: Buffer) {
    this.remove(session);
    this.prune();
    while (this.grants.size >= 32) this.remove(this.grants.keys().next().value!);
    this.grants.set(session, { scope, session, key: Buffer.from(key), created: this.clock() });
  }
  private remove(session: string) {
    this.grants.get(session)?.key.fill(0);
    this.grants.delete(session);
  }
  prune() {
    for (const [session, grant] of this.grants)
      if (this.clock() - grant.created >= 12 * 60 * 60_000 || !this.valid(session)) this.remove(session);
  }
  require(user: AuthenticatedUser, scope: string) {
    if (user.role !== 'admin' || !user.isOwner) throw forbidden('personal.owner');
    this.prune();
    const grant = this.grants.get(user.sessionTokenHash);
    if (!grant || grant.scope !== scope)
      throw new HttpError(
        423,
        'PRIVATE_QUICK_LOCKED',
        'افتح القسم الخاص مرة في جلسة الدخول لتفعيل إضافة المصروف دون كلمة مرور.',
      );
    return grant;
  }
  ready(user: AuthenticatedUser, scope: string) {
    try {
      this.require(user, scope);
      return true;
    } catch (error) {
      if (error instanceof HttpError && error.code === 'PRIVATE_QUICK_LOCKED') return false;
      throw error;
    }
  }
  revoke(scope: string) {
    for (const [session, grant] of this.grants) if (grant.scope === scope) this.remove(session);
  }
  close() {
    for (const session of this.grants.keys()) this.remove(session);
  }
}
