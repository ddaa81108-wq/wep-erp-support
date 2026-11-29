import type { CollectionAssignment } from '../../apiTypes/collections.ts';

// A partial payment can have pending and approved receipts simultaneously.
// Display each account once, with pending work taking priority.
export function collectionStage(assignment: CollectionAssignment): number {
  if (assignment.hasPending) return 1;
  if (assignment.cashOutstandingCount > 0) return 2;
  if (
    assignment.latestStatus === 'approved' &&
    assignment.latestCashReceivedAt &&
    assignment.balanceUnits <= 0
  )
    return 3;
  return 0;
}
