export type CheckState = 'matched' | 'needs_review' | 'mismatch' | 'failed';
export type ReconciliationSummary = {
  checkedAt: string;
  database: string;
  status: CheckState;
  checks: number;
  organizations: Array<{ id: string; issues: number; warnings: number }>;
  incomplete: boolean;
};
export type RestoreSummary = {
  checkedAt: string;
  database: string;
  status: 'verified' | 'failed' | 'unavailable';
  backupFile: string | null;
  backupCreatedAt: string | null;
  tables: number | null;
  financialStatus: CheckState | null;
};
export type ClientRelease = { kind: 'web' | 'android'; version: string; observedAt: string };
export type SystemStatus = {
  checkedAt: string;
  server: { version: string; commit: string | null; dirty: boolean; builtAt: string | null };
  reconciliation: null | {
    checkedAt: string;
    status: CheckState;
    issues: number;
    warnings: number;
    stale: boolean;
  };
  restore: RestoreSummary | null;
  backup: { lastSuccess: string | null; lastError: boolean; filePresent: boolean; stale: boolean };
  fiveAm: { businessDate: string; scheduledAt: string; capturedAt: string } | null;
  requests: {
    count: number;
    failed: number;
    p95Ms: number | null;
    writes: number;
    writeP95Ms: number | null;
  };
  clients: Array<{ userId: string; displayName: string; device: string; release: ClientRelease | null }>;
};
