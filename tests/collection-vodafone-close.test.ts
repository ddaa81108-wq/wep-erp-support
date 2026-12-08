import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vodafoneCollectionFixture } from './helpers/vodafoneCollectionFixture.ts';
import { decideRequest } from '../src/server/vodafone/commands.ts';
import {
  closeCollectionDay,
  listCollections,
  createUnlinkedCollectionReceipt,
  decideUnlinkedCollectionReceipt,
  markCollectionCashReceived,
  markUnlinkedCollectionCashReceived,
  assignCustomers,
} from '../src/server/domain/collections.ts';
import { reconcileFinancials } from '../src/server/domain/financialReconciliation.ts';
import { accountStatement } from '../src/server/vodafone/statement.ts';

for (const kind of ['linked', 'unlinked'] as const) {
  test(`close settled ${kind} receipts referenced by Vodafone without deleting their evidence or changing balances`, async () => {
    const f = await vodafoneCollectionFixture();
    try {
      let receiptId = f.receipt.id;
      if (kind === 'unlinked') {
        // The fixture's linked receipt must be resolved before this batch can close.
        const { decideCollection } = await import('../src/server/domain/collections.ts');
        decideCollection(f.db, f.admin, f.receipt.id, { decision: 'reject' }, 'test');
        const receipt = createUnlinkedCollectionReceipt(
          f.db,
          f.collector,
          { requestId: 'vf-close-unlinked', customerName: 'عميل تجريبي', amountUnits: 30 },
          'test',
        );
        receiptId = receipt.id;
        decideUnlinkedCollectionReceipt(
          f.db,
          f.admin,
          receiptId,
          { decision: 'approve', customerId: f.cards[1], entryType: 'payment' },
          'test',
        );
      }
      const request = f.payment('vf-close-payment');
      decideRequest(
        f.db,
        f.admin,
        request.id,
        {
          requestId: 'vf-close-link',
          action: 'approve',
          expectedVersion: 1,
          confirmCash: true,
          paymentSource: 'collection',
          collectionId: receiptId,
          collectionKind: kind,
        },
        'test',
      );
      if (kind === 'linked') markCollectionCashReceived(f.db, f.admin, receiptId, 'test');
      else markUnlinkedCollectionCashReceived(f.db, f.admin, receiptId, 'test');
      const before = accountStatement(f.db, f.clients[1], new URL('http://local/statement'));
      const batchId = listCollections(f.db, f.admin).openBatches[0].id;
      const result = closeCollectionDay(f.db, f.admin, { batchId, confirmed: true }, 'test');
      assert.equal(result.closed, true);
      assert.equal(listCollections(f.db, f.admin).assignments.length, 0);
      assert.equal(listCollections(f.db, f.collector).assignments.length, 0);
      assert.equal(listCollections(f.db, f.admin).metrics.cashOutstandingUnits, 0);
      assert.equal(f.db.prepare('SELECT COUNT(*) n FROM vf_deposit_collection_links').get()!.n, 1);
      assert.equal(
        f.db
          .prepare(
            `SELECT COUNT(*) n FROM ${kind === 'linked' ? 'collection_submissions' : 'collection_unlinked_receipts'} WHERE id=?`,
          )
          .get(receiptId)!.n,
        1,
      );
      assert.deepEqual(accountStatement(f.db, f.clients[1], new URL('http://local/statement')), before);
      assert.equal(f.balance(), 70);
      assert.equal(f.count(), 1);
      assert.equal(closeCollectionDay(f.db, f.admin, { batchId, confirmed: true }, 'retry').replayed, true);
      const audit = JSON.parse(
        String(
          f.db
            .prepare(
              "SELECT details_json FROM audit_log WHERE action='collection.batch.close' AND entity_id=?",
            )
            .get(batchId)!.details_json,
        ),
      );
      assert.notEqual(audit.exceptional, true, 'Settled historical links are not a cash exception');
      assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(reconcileFinancials(f.db).status, 'matched');
      assert.equal(
        assignCustomers(f.db, f.admin, { customerIds: [f.cards[1]], assigneeUserId: f.collector.id }, 'test')
          .assignmentIds.length,
        1,
      );
    } finally {
      f.db.close();
    }
  });
}
