import test from 'node:test';
import assert from 'node:assert/strict';
import type { CollectionAssignment } from '../src/client/apiTypes/collections.ts';
import { collectionStage } from '../src/client/admin/collections/collectionStages.ts';

test('presentation stages keep partial payments actionable and never create a rejected lane', () => {
  const base: CollectionAssignment = {
    id: 'assignment',
    customerId: 'customer',
    assigneeUserId: 'collector',
    assigneeName: 'Collector',
    customerName: 'Customer',
    phone: null,
    balanceUnits: 1000,
    assignedBalanceUnits: 1000,
    hasPending: 0,
    hasPendingFull: 0,
    assignedAt: '',
    businessDate: '',
    batchId: 'batch',
    latestMode: null,
    latestStatus: null,
    cashOutstandingCount: 0,
    latestCashReceivedAt: null,
    latestDecisionAt: null,
    externalFinancialUpdatedAt: '',
    latestSubmissionAt: null,
  };
  assert.equal(collectionStage(base), 0);
  assert.equal(collectionStage({ ...base, latestStatus: 'rejected' }), 0);
  assert.equal(collectionStage({ ...base, hasPending: 1, cashOutstandingCount: 2 }), 1);
  assert.equal(collectionStage({ ...base, latestStatus: 'approved', cashOutstandingCount: 2 }), 2);
  assert.equal(
    collectionStage({ ...base, latestStatus: 'approved', latestCashReceivedAt: 'today' }),
    0,
    'An account with debt remaining is still awaiting collection after a partial receipt',
  );
  assert.equal(
    collectionStage({ ...base, latestStatus: 'approved', latestCashReceivedAt: 'today', balanceUnits: 0 }),
    3,
  );
  assert.equal(
    collectionStage({ ...base, latestStatus: 'approved', latestCashReceivedAt: 'today', balanceUnits: -100 }),
    3,
    'A handed-over overpayment leaves credit, not an outstanding collection',
  );
  assert.equal(base.balanceUnits, 1000, 'Grouping never changes the financial state');
});
