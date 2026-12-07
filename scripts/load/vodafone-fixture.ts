import type { AppDatabase } from '../../src/server/db/database.ts';
import { inImmediateTransaction } from '../../src/server/db/database.ts';
import { fixtureAdmin } from '../../tests/helpers/financialFixture.ts';
import { createCustomer } from '../../src/server/domain/customers.ts';
import { setRate, submitRequest } from '../../src/server/vodafone/commands.ts';
import { createSession } from '../../src/server/security/sessions.ts';
import { hashPassword } from '../../src/server/security/password.ts';
export type LoadSession = { id: string; cardId: string; token: string; csrfToken: string; username: string };
/** Synthetic bulk setup is outside measured traffic; never touches an installed database. */
export async function seedVodafoneLoad(db: AppDatabase, count: number) {
  const actor = fixtureAdmin(db),
    now = new Date().toISOString();
  setRate(db, actor, { rate: '5.225', expectedVersion: 0 }, 'isolated-load');
  const password = 'Synthetic-load-session-123!',
    passwordHash = await hashPassword(password);
  const sessions: LoadSession[] = [];
  const insertUser = db.prepare(`INSERT INTO users(id,username,display_name,password_hash,role,account_type,
    organization_id,home_branch_id,created_at,updated_at) VALUES(?,?,?,?,'employee','vodafone_customer',?,?,?,?)`);
  const insertAccount =
    db.prepare(`INSERT INTO vf_accounts(user_id,organization_id,customer_id,status,created_at,approved_at)
    VALUES(?,?,?,'active',?,?)`);
  inImmediateTransaction(db, () => {
    for (let i = 0; i < count; i++) {
      const id = 'vf-load-' + i;
      const cardId = String(
        (
          createCustomer(
            db,
            actor,
            { name: 'عميل ضغط تجريبي ' + i, openingBalance: 10000, requestId: 'vf-load-card-' + i },
            'isolated-load',
          ).body.customer as { id: string }
        ).id,
      );
      insertUser.run(
        id,
        id,
        'عميل ضغط ' + i,
        passwordHash,
        actor.organizationId,
        actor.homeBranchId,
        now,
        now,
      );
      insertAccount.run(id, actor.organizationId, cardId, now, now);
      const customer = {
        ...actor,
        id,
        username: id,
        role: 'employee' as const,
        accountType: 'vodafone_customer' as const,
      };
      for (let history = 0; history < 5; history++)
        submitRequest(
          db,
          customer,
          {
            requestId: 'history-' + history,
            kind: 'transfer',
            amountLyd: 25,
            phone: '011' + String(history).padStart(8, '0'),
            rateVersion: 1,
          },
          'isolated-load',
        );
      sessions.push({ id, username: id, cardId, ...createSession(db, id, '1', 12) });
    }
  });
  return {
    clients: sessions,
    admin: { id: actor.id, cardId: '', username: actor.username, ...createSession(db, actor.id, '1', 12) },
    password,
  };
}
