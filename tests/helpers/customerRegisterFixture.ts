import { collectionFixture } from './collectionFixture.ts';
import { createCustomer, addCustomerTransaction } from '../../src/server/domain/customers.ts';

/** Synthetic accounts for row/card parity and local preview; never opens installed data. */
export function customerRegisterFixture(count = 120) {
  const fixture = collectionFixture();
  const { db, admin, collector, other, ids } = fixture;
  db.prepare('UPDATE users SET display_name=? WHERE id=?').run('أحمد — موظف التحصيل', collector.id);
  ids.forEach((id, index) => db.prepare('UPDATE customers SET name=? WHERE id=?').run(`عميل موجّه تجريبي ${index + 1}`, id));
  const names = ['محمد علي', 'أحمد سالم', 'خالد إبراهيم', 'محمود أمين', 'حسن يوسف', 'سالم عمر'];
  const accounts: Array<{ id: string; name: string; amount: number }> = [];
  for (let index = 0; index < count; index++) {
    const amount = index === 0 ? 1234567 : [1, -1, 0][index % 3] * (750 + index * 135);
    const name = `${names[index % names.length]} ${String(index + 1).padStart(3, '0')}`;
    const result = createCustomer(db, admin, { requestId: `register-${index}`, name, openingBalance: Math.max(0, amount) }, 'test');
    const id = String((result.body.customer as { id: string }).id);
    if (amount < 0) addCustomerTransaction(db, admin, id, {
      requestId: `register-credit-${index}`, expectedVersion: 1, type: 'payment', paymentMode: 'partial', inputValue: -amount,
    }, 'test');
    accounts.push({ id, name, amount });
  }
  for (const [kind, name] of [['company', 'شركة تجريبية مستقلة'], ['depositLyd', 'أمانة ليبية تجريبية'], ['depositEgp', 'أمانة مصرية تجريبية']] as const)
    createCustomer(db, admin, { requestId: `register-${kind}`, name, openingBalance: 5000 }, 'test', kind);
  db.prepare('UPDATE customers SET zero_review_pending=1 WHERE current_balance_units=0 AND section_key=?').run('customer_debts');
  db.prepare('INSERT INTO user_permissions(user_id,permission,allowed,updated_at) VALUES(?,?,1,?)').run(other.id, 'debts.read', new Date().toISOString());
  return { ...fixture, accounts };
}
