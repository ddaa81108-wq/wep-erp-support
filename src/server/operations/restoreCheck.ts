import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { decryptBackup } from '../security/backupEncryption.ts';
import { reconciliationCheck } from './reconcileCheck.ts';
import type { RestoreSummary } from '../../shared/systemStatus.ts';

/** Verify an actual backup in an isolated temporary copy. Never opens/migrates the live DB. */
export async function restoreCheck(
  databasePath: string,
  backupPath: string,
  keyPath: string | null,
  directory: string,
): Promise<RestoreSummary> {
  const info = lstatSync(backupPath);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 192 * 1024 * 1024)
    throw new Error('Invalid backup file');
  const manifestInfo = lstatSync(backupPath + '.json');
  if (!manifestInfo.isFile() || manifestInfo.isSymbolicLink() || manifestInfo.size > 65536)
    throw new Error('Invalid backup manifest');
  const manifest = JSON.parse(readFileSync(backupPath + '.json', 'utf8'));
  const encrypted = readFileSync(backupPath);
  if (
    manifest.manifestVersion !== 1 ||
    manifest.file !== basename(backupPath) ||
    manifest.fileSizeBytes !== encrypted.length ||
    manifest.sha256 !== createHash('sha256').update(encrypted).digest('hex') ||
    !Number.isFinite(Date.parse(manifest.createdAt))
  )
    throw new Error('Backup fingerprint mismatch');
  let bytes: Buffer | undefined;
  const temporary = mkdtempSync(join(directory, 'restore-'));
  try {
    if (backupPath.endsWith('.abdobackup')) {
      if (!keyPath) throw new Error('Backup key unavailable');
      bytes = await decryptBackup(
        JSON.parse(encrypted.toString('utf8')),
        readFileSync(keyPath, 'utf8').trim(),
      );
    } else bytes = Buffer.from(encrypted);
    const copy = join(temporary, 'copy.sqlite');
    writeFileSync(copy, bytes, { flag: 'wx', mode: 0o600 });
    const db = new DatabaseSync(copy, { readOnly: true });
    let tables: number;
    try {
      db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
      if (
        db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').all().length
      )
        throw new Error('Invalid restored database');
      const schema = Number(db.prepare('SELECT MAX(version) v FROM schema_migrations').get()!.v);
      if (schema !== manifest.schemaVersion) throw new Error('Restored schema mismatch');
      tables = Number(
        db
          .prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
          .get()!.n,
      );
    } finally {
      db.close();
    }
    const financial = reconciliationCheck(copy);
    return {
      database: resolve(databasePath),
      checkedAt: new Date().toISOString(),
      status: 'verified',
      backupFile: basename(backupPath),
      backupCreatedAt: manifest.createdAt,
      tables,
      financialStatus: financial.status,
    };
  } finally {
    bytes?.fill(0);
    encrypted.fill(0);
    // Only a freshly created child of the specified check directory is removed.
    rmSync(temporary, { recursive: true, force: true });
  }
}
