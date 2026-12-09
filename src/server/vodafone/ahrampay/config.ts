import { readFileSync } from 'node:fs';
import { createAhramPayAdapter } from './adapter.ts';
import type { AppDatabase } from '../../db/database.ts';
import { inImmediateTransaction, nowIso } from '../../db/database.ts';
import type { AuthenticatedUser } from '../../security/sessions.ts';
import { credentialKey } from '../initialCredential.ts';
import { sealPrivate, openPrivate } from '../../personalVault/crypto.ts';
import { admin } from '../support.ts';
import { badRequest, conflict, forbidden } from '../../http/errors.ts';
import { audit } from '../../domain/customerTransactionSupport.ts';
export const AHRAMPAY_PRODUCTION = 'https://ahrampay.com/api/v1/merchant';
export function providerSettings(db: AppDatabase, user: AuthenticatedUser) {
  admin(user);
  return {
    baseUrl: AHRAMPAY_PRODUCTION,
    configured: !!db
      .prepare('SELECT 1 FROM vf_provider_settings WHERE organization_id=?')
      .get(user.organizationId),
    canManage: user.isOwner === true,
  };
}
export function saveProviderSettings(
  db: AppDatabase,
  user: AuthenticatedUser,
  input: Record<string, unknown>,
  correlation: string,
) {
  admin(user);
  if (!user.isOwner) throw forbidden('owner.only');
  const token = typeof input.token === 'string' ? input.token.trim() : '';
  if (!token || token.length > 4096 || /\s/.test(token))
    throw badRequest('VF_PROVIDER_KEY', 'أدخل مفتاح API صالحًا دون مسافات.');
  const key = credentialKey(db),
    bytes = Buffer.from(token);
  try {
    return inImmediateTransaction(db, () => {
      if (
        db
          .prepare(
            "SELECT 1 FROM vf_provider_jobs j JOIN vf_requests r ON r.id=j.request_id WHERE r.organization_id=? AND j.state NOT IN ('completed','rejected') LIMIT 1",
          )
          .get(user.organizationId)
      )
        throw conflict('VF_PROVIDER_BUSY', 'توجد عمليات غير محسومة؛ لا تغيّر حساب المزوّد أثناء متابعتها.');
      db.prepare(
        'INSERT INTO vf_provider_settings VALUES(?,?,?) ON CONFLICT(organization_id) DO UPDATE SET secret=excluded.secret,updated_at=excluded.updated_at',
      ).run(user.organizationId, sealPrivate(bytes, key, 'ahrampay:' + user.organizationId), nowIso());
      audit(
        db,
        user.id,
        user.organizationId,
        'vodafone.provider.configure',
        'organization',
        user.organizationId,
        correlation,
        {},
      );
      return { saved: true };
    });
  } finally {
    key.fill(0);
    bytes.fill(0);
  }
}
export function loadAhramPay(db: AppDatabase, organizationId: string) {
  const row = db
    .prepare('SELECT secret FROM vf_provider_settings WHERE organization_id=?')
    .get(organizationId);
  if (!row) return loadEnvironmentAhramPay();
  const key = credentialKey(db);
  let bytes: Buffer | undefined;
  try {
    bytes = openPrivate(row.secret as Uint8Array, key, 'ahrampay:' + organizationId);
    return createAhramPayAdapter(AHRAMPAY_PRODUCTION, bytes.toString('utf8'));
  } finally {
    key.fill(0);
    bytes?.fill(0);
  }
}
// Opt-in, server-only configuration. No default endpoint or embedded credentials.
export function loadEnvironmentAhramPay() {
  if (process.env.AHRAMPAY_ENABLED !== 'true') return null;
  const base = process.env.AHRAMPAY_BASE_URL;
  const file = process.env.AHRAMPAY_KEY_FILE;
  if (!base || !file) throw new Error('AHRAMPAY_CONFIG_REQUIRED');
  const key = readFileSync(file, 'utf8').trim();
  if (!key || key.length > 4096 || /\s/.test(key)) throw new Error('AHRAMPAY_KEY_INVALID');
  return createAhramPayAdapter(base, key);
}
