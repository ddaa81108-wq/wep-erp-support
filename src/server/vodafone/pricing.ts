import { createHash } from 'node:crypto';
import type { AppDatabase } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { inImmediateTransaction, nowIso } from '../db/database.ts';
import { badRequest, conflict } from '../http/errors.ts';
import { positiveRateMicros } from '../../shared/moneyCalculation.ts';
import { admin } from './support.ts';
import { audit, emitEvent } from '../domain/customerTransactionSupport.ts';

export function priceTier(value: unknown): number {
  if (value === undefined) return 1;
  if (typeof value !== 'number' || ![1, 2, 3].includes(value))
    throw badRequest('VF_TIER', 'اختر أحد مستويات السعر الثلاثة.');
  return value;
}
export function tierRate(db: AppDatabase, organizationId: string, tier: number) {
  return tier === 1
    ? db.prepare('SELECT rate_micros,version FROM vf_settings WHERE organization_id=?').get(organizationId)
    : db
        .prepare('SELECT rate_micros,version FROM vf_price_tiers WHERE organization_id=? AND tier=?')
        .get(organizationId, tier);
}
export function quoteToken(userId: string, accountVersion: number, tier: number, rateVersion: number) {
  return createHash('sha256')
    .update(JSON.stringify([userId, accountVersion, tier, rateVersion]))
    .digest('hex');
}
export function adminRates(db: AppDatabase, organizationId: string) {
  return [1, 2, 3].map((tier) => {
    const row = tierRate(db, organizationId, tier);
    return { tier, rateMicros: row ? Number(row.rate_micros) : null, version: Number(row?.version ?? 0) };
  });
}
export function saveTierRate(
  db: AppDatabase,
  user: AuthenticatedUser,
  input: Record<string, unknown>,
  correlation: string,
) {
  admin(user);
  const tier = priceTier(input.tier),
    rate = positiveRateMicros(input.rate);
  if (!rate) throw badRequest('VF_RATE', 'أدخل سعرًا صحيحًا بالجنيه لكل دينار.');
  return inImmediateTransaction(db, () => {
    const old = tierRate(db, user.organizationId, tier);
    if (input.expectedVersion !== (old?.version ?? 0))
      throw conflict('VF_RATE_CHANGED', 'تغير السعر؛ حدّث الصفحة.');
    if (tier === 1) {
      db.prepare(
        'INSERT INTO vf_settings(organization_id,rate_micros,version,updated_at) VALUES(?,?,1,?) ON CONFLICT(organization_id) DO UPDATE SET rate_micros=excluded.rate_micros,version=vf_settings.version+1,updated_at=excluded.updated_at',
      ).run(user.organizationId, rate, nowIso());
    } else {
      db.prepare(
        'INSERT INTO vf_price_tiers(organization_id,tier,rate_micros,version,updated_at) VALUES(?,?,?,1,?) ON CONFLICT(organization_id,tier) DO UPDATE SET rate_micros=excluded.rate_micros,version=vf_price_tiers.version+1,updated_at=excluded.updated_at',
      ).run(user.organizationId, tier, rate, nowIso());
    }
    audit(
      db,
      user.id,
      user.organizationId,
      'vodafone.rate',
      'vf_settings',
      user.organizationId,
      correlation,
      { tier, rateMicros: rate },
    );
    return {
      events: [emitEvent(db, 'vodafone.rate.changed', user.organizationId, user.id, user.organizationId, {})],
    };
  });
}
