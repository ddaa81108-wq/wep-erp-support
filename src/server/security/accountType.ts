import type { AppDatabase } from '../db/database.ts';
const columns = new WeakMap<AppDatabase, boolean>();
export function accountTypeSql(db: AppDatabase, alias = 'u') {
  let enabled = columns.get(db);
  if (enabled === undefined) {
    enabled = db
      .prepare('PRAGMA table_info(users)')
      .all()
      .some((row) => row.name === 'account_type');
    columns.set(db, enabled);
  }
  return enabled ? `${alias}.account_type` : "'staff'";
}
