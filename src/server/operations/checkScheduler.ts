import { Worker } from 'node:worker_threads';
import { existsSync, lstatSync, readdirSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ServerConfig } from '../config.ts';
import { backupStatus } from '../domain/backupStatus.ts';
import { checkDirectory, readCheck, cleanCheckRuns, writeCheck } from './checkFiles.ts';

export function checkDue(
  action: 'reconciliation' | 'restore',
  checkedAt: string | undefined,
  now = new Date(),
) {
  if (!checkedAt || !Number.isFinite(Date.parse(checkedAt))) return true;
  const last = new Date(checkedAt);
  // Daily after 05:15 Libya; monthly restore, plus at most one retry a day after failure.
  if (action === 'restore') return now.getTime() - last.getTime() >= 30 * 86400000;
  const day = (date: Date) =>
    new Date(date.getTime() + 2 * 3600000 - (5 * 60 + 15) * 60000).toISOString().slice(0, 10);
  return day(now) !== day(last) && now.getTime() - last.getTime() >= 3600000;
}
export function startOperationalChecks(
  config: ServerConfig,
  timing = { initialMs: 30_000, intervalMs: 60_000 },
) {
  if (config.databasePath === ':memory:' || !existsSync(config.databasePath)) return () => {};
  const databasePath = resolve(config.databasePath),
    directory = checkDirectory(databasePath);
  cleanCheckRuns(directory);
  const installed = resolve(process.env.ProgramData ?? 'C:\\ProgramData', 'AbdoErpLocal');
  const isInstalled = databasePath.toLowerCase() === resolve(installed, 'data/abdo-erp.sqlite').toLowerCase();
  let worker: Worker | undefined,
    stopped = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const lastAttempt = new Map<string, number>();
  const tick = () => {
    if (worker || stopped) return;
    for (const action of ['reconciliation', 'restore'] as const) {
      if (Date.now() - (lastAttempt.get(action) ?? 0) < 3600000) continue;
      const previous = readCheck(directory, action, databasePath);
      if (previous?.status === 'failed') {
        if (Date.now() - Date.parse(previous.checkedAt) < 86400000) continue;
      } else if (!checkDue(action, previous?.checkedAt)) continue;
      let backupPath: string | undefined;
      if (action === 'restore') {
        const folder = config.backupDirectory || (isInstalled ? backupStatus()?.output : undefined);
        if (!folder || !existsSync(folder)) continue;
        const backups = readdirSync(folder)
          .filter((name) => /^abdo-erp-.*\.(sqlite|abdobackup)$/.test(name))
          .map((name) => join(folder, name))
          .filter((path) => {
            const info = lstatSync(path);
            return info.isFile() && !info.isSymbolicLink();
          })
          .sort((a, b) => b.localeCompare(a));
        backupPath = backups[0];
        if (!backupPath) continue;
      }
      lastAttempt.set(action, Date.now());
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const runDirectory = mkdtempSync(join(directory, `run-${process.pid}-`));
      const file = new URL(
        import.meta.url.endsWith('.ts') ? './operationalWorker.ts' : './operationalWorker.mjs',
        import.meta.url,
      );
      worker = new Worker(file, {
        workerData: {
          databasePath,
          directory,
          action,
          backupPath,
          runDirectory,
          keyPath: isInstalled ? join(installed, 'secrets/backup-encryption.key') : null,
        },
      });
      const finish = (code: number) => {
        clearTimeout(timeout);
        worker = undefined;
        if (code !== 0) {
          const base = {
            database: databasePath,
            checkedAt: new Date().toISOString(),
            status: 'failed' as const,
          };
          try {
            writeCheck(
              directory,
              action,
              action === 'reconciliation'
                ? { ...base, checks: 0, organizations: [], incomplete: true }
                : { ...base, backupFile: null, backupCreatedAt: null, tables: null, financialStatus: null },
            );
          } catch {
            /* missing evidence remains unknown, never healthy */
          }
        }
        try {
          rmSync(runDirectory, { recursive: true, force: true });
        } catch {
          /* retry cleanup on next startup */
        }
      };
      worker.once('error', () => {});
      worker.once('exit', finish);
      timeout = setTimeout(() => {
        void worker?.terminate();
      }, 5 * 60_000);
      timeout.unref();
      break;
    }
  };
  const safeTick = () => {
    try {
      tick();
    } catch {
      /* unavailable remains unknown; never interrupt financial requests */
    }
  };
  const initial = setTimeout(safeTick, timing.initialMs);
  initial.unref();
  const timer = setInterval(safeTick, timing.intervalMs);
  timer.unref();
  return () => {
    stopped = true;
    clearTimeout(initial);
    clearInterval(timer);
    clearTimeout(timeout);
    return worker?.terminate();
  };
}
