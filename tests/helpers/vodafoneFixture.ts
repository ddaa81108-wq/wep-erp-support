import { openDatabase } from '../../src/server/db/database.ts';
import { fixtureAdmin } from './financialFixture.ts';
import { createCustomer } from '../../src/server/domain/customers.ts';
import { inviteClient, registerClient, decideAccount } from '../../src/server/vodafone/accounts.ts';
import { setRate } from '../../src/server/vodafone/commands.ts';
import { addCustomerTransaction } from '../../src/server/domain/customerTransactions.ts';
import type { AuthenticatedUser } from '../../src/server/security/sessions.ts';
export const testProof =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXioAAAAASUVORK5CYII=';
export async function vodafoneFixture(path = ':memory:') {
  const db = openDatabase(path),
    admin = fixtureAdmin(db);
  setRate(db, admin, { rate: '5.225', expectedVersion: 0 }, 'fixture');
  const clients: AuthenticatedUser[] = [],
    cards: string[] = [];
  for (let i = 0; i < 2; i++) {
    const card = String(
      (
        createCustomer(
          db,
          admin,
          {
            name: i ? 'عميل تجريبي ثانٍ' : 'عميل فودافون التجريبي',
            openingBalance: i ? 100 : 0,
            requestId: 'vf-fixture-card-' + i,
          },
          'fixture',
        ).body.customer as { id: string }
      ).id,
    );
    cards.push(card);
    if (!i)
      addCustomerTransaction(
        db,
        admin,
        card,
        {
          requestId: 'vf-fixture-credit',
          expectedVersion: 1,
          type: 'payment',
          paymentMode: 'partial',
          inputValue: 100,
          calculationMode: 'direct',
          date: new Date().toISOString(),
        },
        'fixture',
      );
    const invite = inviteClient(db, admin, { customerId: card }, 'fixture');
    const result = await registerClient(
      db,
      {
        invite: invite.token,
        username: 'vf-test-' + i,
        displayName: 'عميل الاختبار ' + i,
        password: 'SyntheticClient123!',
        confirmPassword: 'SyntheticClient123!',
      },
      'fixture',
    );
    decideAccount(db, admin, result.userId, { action: 'approve', expectedVersion: 1 }, 'fixture');
    clients.push({
      ...admin,
      id: result.userId,
      username: 'vf-test-' + i,
      displayName: 'عميل الاختبار ' + i,
      role: 'employee',
      accountType: 'vodafone_customer',
    });
  }
  return { db, admin, clients, cards };
}
