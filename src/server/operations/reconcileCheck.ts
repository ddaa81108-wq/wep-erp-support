import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { reconcileFinancials } from '../domain/financialReconciliation.ts';
import type { ReconciliationSummary } from '../../shared/systemStatus.ts';

export function reconciliationCheck(databasePath: string): ReconciliationSummary {
  const db = new DatabaseSync(databasePath, { readOnly: true, timeout: 1000 });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
    const result = reconcileFinancials(db);
    return {
      database: resolve(databasePath),
      checkedAt: result.checkedAt,
      status: result.status as ReconciliationSummary['status'],
      checks: result.checks,
      incomplete: result.issuesTruncated || result.warningsTruncated,
      organizations: result.organizations.map((org) => ({
        id: org.organizationId,
        issues: result.issues.filter(
          (item) => item.organizationId === org.organizationId || item.organizationId === null,
        ).length,
        warnings: result.warnings.filter((item) => item.organizationId === org.organizationId).length,
      })),
    };
  } finally {
    db.close();
  }
}
