import { DatabaseSync, backup } from 'node:sqlite';
import { mkdirSync, existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { conflict } from '../http/errors.ts';

/** Separate encrypted store: never attached to the ERP financial database. */
export class PersonalVaultStore {
  readonly db: DatabaseSync;
  private busy = false;
  backupReady = false;
  readonly directory: string;
  constructor(directory: string) {
    this.directory = directory;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(directory, 'personal-vault.sqlite'), { timeout: 5000 });
    this.db
      .exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;
      CREATE TABLE IF NOT EXISTS vault_owners(scope TEXT PRIMARY KEY,password_box TEXT NOT NULL,recovery_box TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS vault_owner_session_keys(scope TEXT PRIMARY KEY REFERENCES vault_owners(scope),sealed_key BLOB NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS vault_entries(id TEXT PRIMARY KEY,scope TEXT NOT NULL REFERENCES vault_owners(scope),occurred_at TEXT NOT NULL,version INTEGER NOT NULL,deleted INTEGER NOT NULL DEFAULT 0,payload BLOB NOT NULL) STRICT;
      CREATE INDEX IF NOT EXISTS idx_private_entries ON vault_entries(scope,occurred_at,id);
      CREATE TABLE IF NOT EXISTS vault_documents(id TEXT PRIMARY KEY,scope TEXT NOT NULL REFERENCES vault_owners(scope),entry_id TEXT REFERENCES vault_entries(id),size INTEGER NOT NULL,created_at TEXT NOT NULL,deleted INTEGER NOT NULL DEFAULT 0,metadata BLOB NOT NULL,contents BLOB NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS vault_requests(scope TEXT NOT NULL,request_id TEXT NOT NULL,signature TEXT NOT NULL,result BLOB NOT NULL,PRIMARY KEY(scope,request_id)) STRICT;
      CREATE TABLE IF NOT EXISTS vault_failures(scope TEXT NOT NULL,at INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS vault_state(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL) STRICT;
      INSERT OR IGNORE INTO vault_state VALUES(1,0);
      CREATE INDEX IF NOT EXISTS idx_private_failures ON vault_failures(scope,at);`);
    this.backupReady = this.checkBackup();
  }
  private checkBackup() {
    const file = join(this.directory, 'backups', 'personal-vault.sqlite');
    if (!existsSync(file)) return false;
    let copy: DatabaseSync | undefined;
    try {
      copy = new DatabaseSync(file, { readOnly: true });
      return (
        copy.prepare('PRAGMA quick_check').get()?.quick_check === 'ok' &&
        copy.prepare('SELECT revision FROM vault_state WHERE id=1').get()?.revision ===
          this.db.prepare('SELECT revision FROM vault_state WHERE id=1').get()!.revision
      );
    } catch {
      return false;
    } finally {
      copy?.close();
    }
  }
  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  async write<T>(work: () => T): Promise<T> {
    if (this.busy) throw conflict('PRIVATE_BUSY', 'انتظر اكتمال الحفظ الحالي.');
    this.busy = true;
    try {
      const result = this.transaction(() => {
        const value = work();
        this.db.prepare('UPDATE vault_state SET revision=revision+1 WHERE id=1').run();
        return value;
      });
      // The confirmed write remains confirmed even if a backup cannot finish.
      let temp: string | undefined;
      try {
        const root = join(this.directory, 'backups');
        mkdirSync(root, { recursive: true, mode: 0o700 });
        temp = join(root, `copy-${randomUUID()}.sqlite`);
        await backup(this.db, temp);
        renameSync(temp, join(root, 'personal-vault.sqlite'));
        this.backupReady = true;
      } catch {
        this.backupReady = false;
      } finally {
        if (temp) {
          try {
            rmSync(temp, { force: true });
          } catch {
            /* A failed temporary backup never changes the confirmed ledger. */
          }
        }
      }
      return result;
    } finally {
      this.busy = false;
    }
  }
  close() {
    this.db.close();
  }
}
