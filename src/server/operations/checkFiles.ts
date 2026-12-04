import { mkdirSync, readFileSync, renameSync, writeFileSync, readdirSync, lstatSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { ReconciliationSummary, RestoreSummary } from '../../shared/systemStatus.ts';

export function checkDirectory(databasePath: string) {
  const path = resolve(databasePath);
  return join(
    dirname(path),
    'operations-checks',
    createHash('sha256').update(path).digest('hex').slice(0, 16),
  );
}
export function cleanCheckRuns(directory: string) {
  // Dedicated generated workspace only, after the previous server process has exited.
  try {
    for (const name of readdirSync(directory)) {
      const generated = name.match(/^run-(\d+)-[a-zA-Z0-9]{6}$/);
      if (!generated) continue;
      try {
        process.kill(Number(generated[1]), 0);
        continue;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') continue;
      }
      const path = join(resolve(directory), name),
        info = lstatSync(path);
      if (info.isDirectory() && !info.isSymbolicLink()) rmSync(path, { recursive: true, force: true });
    }
  } catch {
    /* never make financial startup depend on a housekeeping operation */
  }
}
export function readCheck<T extends ReconciliationSummary | RestoreSummary>(
  directory: string,
  name: 'reconciliation' | 'restore',
  databasePath: string,
): T | null {
  try {
    const file = join(directory, name + '.json'),
      info = lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 256 * 1024) return null;
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (
      value.format !== 1 ||
      value.database !== resolve(databasePath) ||
      !Number.isFinite(Date.parse(value.checkedAt))
    )
      return null;
    if (
      name === 'reconciliation' &&
      (!['matched', 'mismatch', 'needs_review', 'failed'].includes(value.status) ||
        typeof value.incomplete !== 'boolean' ||
        !Number.isSafeInteger(value.checks) ||
        value.checks < 0 ||
        !Array.isArray(value.organizations) ||
        !value.organizations.every(
          (org: { id: unknown; issues: number; warnings: number }) =>
            typeof org.id === 'string' &&
            Number.isSafeInteger(org.issues) &&
            org.issues >= 0 &&
            Number.isSafeInteger(org.warnings) &&
            org.warnings >= 0,
        ))
    )
      return null;
    if (name === 'restore' && !['verified', 'failed', 'unavailable'].includes(value.status)) return null;
    if (
      name === 'restore' &&
      value.status === 'verified' &&
      (!Number.isSafeInteger(value.tables) ||
        value.tables < 1 ||
        !['matched', 'mismatch', 'needs_review'].includes(value.financialStatus) ||
        !Number.isFinite(Date.parse(value.backupCreatedAt)))
    )
      return null;
    return value as T;
  } catch {
    return null;
  }
}
export function writeCheck(
  directory: string,
  name: 'reconciliation' | 'restore',
  value: ReconciliationSummary | RestoreSummary,
) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, name + '.json');
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, JSON.stringify({ format: 1, ...value }), { mode: 0o600, flag: 'wx' });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}
