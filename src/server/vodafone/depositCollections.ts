import type { AppDatabase } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { conflict } from '../http/errors.ts';
import { admin, requestRow, type Row } from './support.ts';
import { decideCollection } from '../domain/collections.ts';
import { nowIso } from '../db/database.ts';
import { customerAccount } from '../domain/customerAccountRepository.ts';
const candidates = `SELECT s.id,'linked' AS kind,s.status,s.amount_units AS amountUnits,
 s.submitted_at AS submittedAt,u.display_name AS collectorName,s.approved_transaction_id AS transactionId
 FROM collection_submissions s JOIN users u ON u.id=s.collector_user_id
 WHERE s.customer_id=? AND s.status IN ('pending','approved')
 UNION ALL SELECT r.id,'unlinked',r.status,r.amount_units,r.submitted_at,u.display_name,r.approved_transaction_id
 FROM collection_unlinked_receipts r JOIN users u ON u.id=r.collector_user_id
 WHERE r.linked_customer_id=? AND r.status='approved' AND r.entry_type='payment' AND r.currency='LYD'`;
export function depositCollections(db: AppDatabase, actor: AuthenticatedUser, id: string) {
  admin(actor);
  const row = requestRow(db, actor, id);
  if (row.kind !== 'payment') throw conflict('VF_PAYMENT_ONLY', 'هذا الإجراء للإيداعات فقط.');
  return {
    items: db
      .prepare(
        `SELECT x.* FROM (${candidates}) x
    WHERE x.amountUnits=? AND NOT EXISTS(SELECT 1 FROM vf_deposit_collection_links l
      WHERE l.submission_id=x.id OR l.unlinked_receipt_id=x.id)
    AND (x.status='pending' OR EXISTS(SELECT 1 FROM debt_transactions t WHERE t.id=x.transactionId
      AND t.customer_id=? AND t.transaction_status='posted' AND t.deleted_at IS NULL
      AND t.cycle_id=(SELECT id FROM customer_cycles WHERE customer_id=t.customer_id AND status='active')
      AND t.entry_type='payment' AND t.currency='LYD' AND t.amount_units=x.amountUnits))
    ORDER BY x.submittedAt DESC LIMIT 100`,
      )
      .all(String(row.customer_id), String(row.customer_id), Number(row.lyd_units), String(row.customer_id)),
  };
}
/** Called inside the deposit decision's immediate transaction, including employee approval. */
export function linkDepositCollection(
  db: AppDatabase,
  actor: AuthenticatedUser,
  row: Row,
  input: Record<string, unknown>,
  correlation: string,
) {
  customerAccount(db, String(row.customer_id), actor.organizationId);
  const id = String(input.collectionId ?? ''),
    kind = input.collectionKind;
  if (!id || !['linked', 'unlinked'].includes(String(kind)))
    throw conflict('VF_COLLECTION_REQUIRED', 'اختر استلام الموظف الصحيح أولًا.');
  const candidate = depositCollections(db, actor, String(row.id)).items.find(
    (item) => item.id === id && item.kind === kind,
  );
  if (!candidate)
    throw conflict(
      'VF_COLLECTION_CHANGED',
      'الاستلام غير متاح أو لا يطابق العميل والمبلغ، أو رُبط بإيداع سابق.',
    );
  const events: number[] = [];
  if (candidate.status === 'pending') {
    const result = decideCollection(
      db,
      actor,
      id,
      { decision: 'approve', note: `اعتماد مع إيداع فودافون ${row.id}` },
      correlation,
    );
    events.push(...result.eventSequences);
  }
  const table = kind === 'linked' ? 'collection_submissions' : 'collection_unlinked_receipts';
  const receipt = db
    .prepare(`SELECT approved_transaction_id FROM ${table} WHERE id=? AND status='approved'`)
    .get(id);
  const transactionId = String(receipt?.approved_transaction_id ?? '');
  const transaction = db
    .prepare(
      `SELECT 1 FROM debt_transactions WHERE id=? AND customer_id=?
    AND currency='LYD' AND amount_units=? AND entry_type='payment' AND transaction_status='posted' AND deleted_at IS NULL`,
    )
    .get(transactionId, String(row.customer_id), Number(row.lyd_units));
  if (!transaction) throw conflict('VF_COLLECTION_CHANGED', 'تغيّرت حركة الاستلام؛ حدّث البيانات.');
  db.prepare('INSERT INTO vf_deposit_collection_links VALUES(?,?,?,?,?)').run(
    String(row.id),
    kind === 'linked' ? id : null,
    kind === 'unlinked' ? id : null,
    transactionId,
    nowIso(),
  );
  return { transactionId, events };
}
