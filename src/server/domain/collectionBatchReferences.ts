import type { AppDatabase } from '../db/database.ts';

/** Completed Vodafone acknowledgements retain their original collection evidence. */
export function hasLinkedDepositReceipts(db: AppDatabase, batchId: string) {
  return Boolean(
    db
      .prepare(
        `
    SELECT 1 FROM collection_submissions s
      JOIN vf_deposit_collection_links l ON l.submission_id=s.id WHERE s.batch_id=?
    UNION ALL
    SELECT 1 FROM collection_unlinked_receipts r
      JOIN vf_deposit_collection_links l ON l.unlinked_receipt_id=r.id WHERE r.batch_id=?
    LIMIT 1
  `,
      )
      .get(batchId, batchId),
  );
}
