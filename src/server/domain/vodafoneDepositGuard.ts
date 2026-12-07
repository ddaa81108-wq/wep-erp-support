import type { AppDatabase } from '../db/database.ts';
import { conflict } from '../http/errors.ts';
/** A receipt acknowledged by the client portal must retain its original financial evidence. */
export function assertNotLinkedVodafoneDeposit(db: AppDatabase, transactionId: string) {
  if (
    !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='vf_deposit_collection_links'").get()
  )
    return;
  if (db.prepare('SELECT 1 FROM vf_deposit_collection_links WHERE transaction_id=?').get(transactionId))
    throw conflict(
      'VF_DEPOSIT_LINKED',
      'هذا التسديد مرتبط بإيداع عميل معتمد؛ لا يمكن تعديله أو إلغاؤه منفردًا.',
    );
}
