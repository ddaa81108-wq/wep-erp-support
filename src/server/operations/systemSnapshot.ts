import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { AppDatabase } from '../db/database.ts';
import type { ServerConfig } from '../config.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { forbidden } from '../http/errors.ts';
import { BUILD_INFO } from '../../shared/buildInfo.ts';
import type { ReconciliationSummary, RestoreSummary, SystemStatus } from '../../shared/systemStatus.ts';
import { backupStatus, installedDatabase } from '../domain/backupStatus.ts';
import { checkDirectory, readCheck } from './checkFiles.ts';
import { clientRelease, requestMeasurements } from './measurements.ts';

export function systemSnapshot(db: AppDatabase, config: ServerConfig, user: AuthenticatedUser): SystemStatus {
  if (user.role !== 'admin' || !user.isOwner) throw forbidden('operations.owner');
  const path = String(
    db
      .prepare('PRAGMA database_list')
      .all()
      .find((row) => row.name === 'main')?.file ?? '',
  );
  const dir = checkDirectory(path || config.databasePath);
  const reconciliation = path ? readCheck<ReconciliationSummary>(dir, 'reconciliation', path) : null;
  const restore = path ? readCheck<RestoreSummary>(dir, 'restore', path) : null;
  const org = reconciliation?.organizations.find((item) => item.id === user.organizationId);
  const backup = installedDatabase(db) ? backupStatus() : null;
  const folder = backup?.output,
    file = backup?.lastFile;
  const closing = db
    .prepare(
      'SELECT business_date,scheduled_at,captured_at FROM daily_financial_closings WHERE organization_id=? ORDER BY business_date DESC LIMIT 1',
    )
    .get(user.organizationId);
  const sessions = db
    .prepare(
      `SELECT s.token_hash,u.id,u.display_name,s.user_agent FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE u.organization_id=? AND s.revoked_at IS NULL AND s.expires_at>? AND u.is_active=1 ORDER BY s.last_seen_at DESC LIMIT 100`,
    )
    .all(user.organizationId, new Date().toISOString());
  return {
    checkedAt: new Date().toISOString(),
    server: BUILD_INFO,
    reconciliation: reconciliation
      ? {
          checkedAt: reconciliation.checkedAt,
          status:
            reconciliation.status === 'failed'
              ? 'failed'
              : reconciliation.incomplete || !org
                ? 'needs_review'
                : org.issues
                  ? 'mismatch'
                  : org.warnings
                    ? 'needs_review'
                    : 'matched',
          issues: org?.issues ?? 0,
          warnings: org?.warnings ?? 0,
          stale: Date.now() - Date.parse(reconciliation.checkedAt) > 26 * 3600000,
        }
      : null,
    restore,
    backup: {
      lastSuccess: backup?.lastSuccess ?? null,
      lastError: Boolean(backup?.lastError),
      filePresent: Boolean(
        folder && file && basename(file) === file && existsSync(join(resolve(folder), file)),
      ),
      stale: !backup?.lastSuccess || Date.now() - Date.parse(backup.lastSuccess) > 7 * 3600000,
    },
    fiveAm: closing
      ? {
          businessDate: String(closing.business_date),
          scheduledAt: String(closing.scheduled_at),
          capturedAt: String(closing.captured_at),
        }
      : null,
    requests: requestMeasurements(db, user.organizationId),
    clients: sessions.map((row) => ({
      userId: String(row.id),
      displayName: String(row.display_name),
      device: /Android/i.test(String(row.user_agent)) ? 'Android' : 'Web',
      release: clientRelease(db, String(row.token_hash), user.organizationId, String(row.id)),
    })),
  };
}
