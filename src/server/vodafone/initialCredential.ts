import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AppDatabase } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { sealPrivate, openPrivate } from '../personalVault/crypto.ts';
import { admin } from './support.ts';
import { notFound } from '../http/errors.ts';
import { audit } from '../domain/customerTransactionSupport.ts';
const memoryKeys = new WeakMap<AppDatabase, Buffer>();
export function credentialKey(db: AppDatabase) {
  const configured = process.env.ABDO_SECURITY_KEY_FILE;
  const file = String(
    db
      .prepare('PRAGMA database_list')
      .all()
      .find((r) => r.name === 'main')?.file ?? '',
  );
  if (!configured && !file) {
    let key = memoryKeys.get(db);
    if (!key) {
      key = randomBytes(32);
      memoryKeys.set(db, key);
    }
    return Buffer.from(key);
  }
  const path = configured || join(dirname(file), 'secrets', 'vodafone-credentials.key');
  if (!configured) {
    mkdirSync(dirname(path), { recursive: true });
    try {
      writeFileSync(path, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  const text = readFileSync(path, 'utf8').trim();
  if (!/^[a-f\d]{64}$/i.test(text)) throw new Error('Invalid credential encryption key.');
  return Buffer.from(text, 'hex');
}
export function saveInitialCredential(db: AppDatabase, userId: string, password: string) {
  const key = credentialKey(db),
    bytes = Buffer.from(password);
  try {
    db.prepare('INSERT INTO vf_initial_credentials(user_id,secret) VALUES(?,?)').run(
      userId,
      sealPrivate(bytes, key, 'vf-initial:' + userId),
    );
  } finally {
    key.fill(0);
    bytes.fill(0);
  }
}
export function revealInitialCredential(
  db: AppDatabase,
  actor: AuthenticatedUser,
  userId: string,
  correlation: string,
) {
  admin(actor);
  const row = db
    .prepare(
      "SELECT c.secret FROM vf_initial_credentials c JOIN users u ON u.id=c.user_id JOIN vf_accounts a ON a.user_id=u.id WHERE u.id=? AND u.organization_id=? AND u.must_change_password=1 AND u.account_type='vodafone_customer' AND a.status<>'disabled'",
    )
    .get(userId, actor.organizationId);
  if (!row) throw notFound('initial-password');
  const key = credentialKey(db);
  let clear: Buffer | undefined;
  try {
    clear = openPrivate(row.secret as Uint8Array, key, 'vf-initial:' + userId);
    audit(
      db,
      actor.id,
      actor.organizationId,
      'vodafone.initial-password.view',
      'user',
      userId,
      correlation,
      {},
    );
    return { temporaryPassword: clear.toString('utf8') };
  } finally {
    key.fill(0);
    clear?.fill(0);
  }
}
