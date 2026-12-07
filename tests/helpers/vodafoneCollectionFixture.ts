import { vodafoneFixture } from './vodafoneFixture.ts';
import { assignCustomers, submitCollection } from '../../src/server/domain/collections.ts';
import { submitRequest } from '../../src/server/vodafone/commands.ts';
export async function vodafoneCollectionFixture() {
  const f = await vodafoneFixture();
  const now = new Date().toISOString(),
    collectorId = 'vf-collection-employee';
  f.db
    .prepare(
      `INSERT INTO users(id,username,display_name,password_hash,role,organization_id,home_branch_id,created_at,updated_at)
    VALUES(?,?,?,'test-only','employee',?,?,?,?)`,
    )
    .run(
      collectorId,
      collectorId,
      'موظف تحصيل تجريبي',
      f.admin.organizationId,
      f.admin.homeBranchId,
      now,
      now,
    );
  for (const permission of ['collections.read', 'collections.write'])
    f.db
      .prepare('INSERT INTO user_permissions(user_id,permission,allowed,updated_at) VALUES(?,?,1,?)')
      .run(collectorId, permission, now);
  const collector = {
    ...f.admin,
    id: collectorId,
    username: collectorId,
    role: 'employee' as const,
    permissions: new Set(['collections.read', 'collections.write']),
  };
  const assignment = assignCustomers(
    f.db,
    f.admin,
    { customerIds: [f.cards[1]], assigneeUserId: collectorId },
    'test',
  ).assignmentIds[0];
  const receipt = submitCollection(
    f.db,
    collector,
    assignment,
    { requestId: 'employee-payment-30', mode: 'partial', amountUnits: 30 },
    'test',
  );
  const payment = (key: string, client = f.clients[1], amount = 30) =>
    submitRequest(f.db, client, { requestId: key, kind: 'payment', amountLyd: amount }, 'test').item;
  const balance = () =>
    Number(f.db.prepare('SELECT current_balance_units n FROM customers WHERE id=?').get(f.cards[1])!.n);
  const count = () =>
    Number(
      f.db
        .prepare("SELECT COUNT(*) n FROM debt_transactions WHERE customer_id=? AND entry_type='payment'")
        .get(f.cards[1])!.n,
    );
  return { ...f, collector, receipt, payment, balance, count };
}
