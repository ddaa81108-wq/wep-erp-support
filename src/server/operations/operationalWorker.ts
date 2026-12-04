import { workerData, parentPort } from 'node:worker_threads';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { reconciliationCheck } from './reconcileCheck.ts';
import { restoreCheck } from './restoreCheck.ts';
import { writeCheck } from './checkFiles.ts';

const { databasePath, directory, action, backupPath, keyPath, runDirectory } = workerData;
mkdirSync(directory, { recursive: true, mode: 0o700 });
try {
  const result =
    action === 'reconciliation'
      ? reconciliationCheck(databasePath)
      : await restoreCheck(databasePath, backupPath, keyPath, runDirectory);
  writeCheck(directory, action, result);
  parentPort?.postMessage({ ok: true });
} catch {
  // Persist failure without paths, secrets, SQL or financial values in the message.
  const base = {
    database: resolve(databasePath),
    checkedAt: new Date().toISOString(),
    status: 'failed' as const,
  };
  writeCheck(
    directory,
    action,
    action === 'reconciliation'
      ? { ...base, checks: 0, organizations: [], incomplete: true }
      : { ...base, backupFile: null, backupCreatedAt: null, tables: null, financialStatus: null },
  );
  parentPort?.postMessage({ ok: false });
}
