import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';
import { collectionFixture } from './helpers/collectionFixture.ts';
import { createCustomer, addCustomerTransaction } from '../src/server/domain/customers.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';

const { db, admin, collector, ids } = collectionFixture();
const sections = ['customers', 'companies'] as const;
const accounts = sections.map((section) => {
  const kind = section === 'customers' ? 'customer' : 'company';
  const create = (suffix: string, balance: number) => {
    const result = createCustomer(db, admin, {
      requestId: `routing-surface-${section}-${suffix}`, name: `اختبار ${section} ${suffix}`, openingBalance: Math.max(0, balance),
    }, 'test', kind);
    const id = String((result.body.customer as { id: string }).id);
    if (balance < 0) addCustomerTransaction(db, admin, id, {
      requestId: `routing-surface-credit-${section}`, expectedVersion: Number(db.prepare('SELECT version FROM customers WHERE id=?').get(id)!.version),
      type: 'payment', paymentMode: 'partial', inputValue: -balance, calculationMode: 'direct',
    }, 'test', kind);
    return id;
  };
  return { section, positive: create('موجب', 100), zero: create('صفر', 0), credit: create('أمانة', -100) };
});
const financialState = () => JSON.stringify(db.prepare('SELECT id,current_balance_units,version FROM customers ORDER BY id').all());
const before = financialState();
const countAssignments = () => Number(db.prepare('SELECT COUNT(*) n FROM debt_assignments').get()!.n);
const initialCount = countAssignments();
const server = createApp(db, loadConfig({ databasePath: ':memory:', publicOrigin: '', secureCookie: false, internetRequired: false }));
const browser = await chromium.launch();
mkdirSync('artifacts/routing-card-surface', { recursive: true });
try {
  await listen(server, '127.0.0.1', 0);
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  await context.addCookies([{ name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base }]);
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  for (const account of accounts) {
    const sectionCount = countAssignments();
    for (const appearance of ['original', '03', 'cockpit']) {
      await page.goto(base + '/erp');
      await page.evaluate(({ id, section, appearance }) => {
        localStorage.setItem('abdo-erp-active-section:' + id, section);
        localStorage.setItem('abdo-shell-appearance', appearance);
      }, { id: admin.id, section: account.section, appearance });
      await page.reload();
      const card = page.locator(`[data-customer-id="${account.positive}"]`);
      await expect(card).toBeVisible({ timeout: 20_000 });
      await page.locator('.routing-card').click();
      await expect(page.locator('.routing-select,input[type="checkbox"]')).toHaveCount(0);
      const main = card.locator('.customer-card-main,.customer-register-open');
      for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
        await card.scrollIntoViewIfNeeded();
        const box = await card.boundingBox(); assert.ok(box);
        await card.click({ position: { x: 2, y: box.height / 2 } });
        await expect(main).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('.routing-bar')).toContainText('تم اختيار 1 كارت');
        await card.locator('.customer-name-line,.customer-register-open').click();
        await expect(main).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator('.routing-bar')).toContainText('تم اختيار 0 كارت');
        await main.focus(); await page.keyboard.press('Space');
        await expect(main).toHaveAttribute('aria-pressed', 'true');
        await page.keyboard.press('Enter');
        await expect(main).toHaveAttribute('aria-pressed', 'false');
        for (const unavailableId of [account.zero, account.credit, ...(account.section === 'customers' ? [ids[0]] : [])]) {
          const unavailable = page.locator(`[data-customer-id="${unavailableId}"]`);
          await expect(unavailable.locator('.customer-card-main,.customer-register-open')).toBeDisabled();
          await expect(unavailable).not.toHaveAttribute('data-routing-selectable');
        }
        await expect(page.locator('.ledger-shade')).toHaveCount(0);
        assert.equal(countAssignments(), sectionCount, 'Selecting never sends an assignment');
      }
      await main.click();
      await page.screenshot({ path: `artifacts/routing-card-surface/${account.section}-${appearance}.png`, fullPage: true });
      await page.locator('.routing-card').click();
      await expect(card).not.toHaveClass(/selected-routing/);
      await expect(main).not.toHaveAttribute('aria-pressed');
      await main.click();
      await expect(page.locator('.ledger-panel')).toBeVisible();
      await page.getByRole('button', { name: 'إغلاق السجل', exact: true }).click();
    }
    // Confirm once through the actual API path after selection, for each section.
    await page.locator('.routing-card').click();
    await page.locator(`[data-customer-id="${account.positive}"] :is(.customer-card-main,.customer-register-open)`).click();
    await page.locator('.routing-bar select').selectOption(collector.id);
    await page.getByRole('button', { name: 'تأكيد التوجيه', exact: true }).click();
    await expect(page.locator('.routing-bar')).toHaveCount(0);
    const assigned = db.prepare("SELECT assignee_user_id FROM debt_assignments WHERE customer_id=? AND status='active'").get(account.positive);
    assert.equal(assigned?.assignee_user_id, collector.id);
  }
  assert.equal(countAssignments(), initialCount + 2);
  assert.equal(financialState(), before, 'Assignment selection does not change money or ledger versions');
  assert.deepEqual(errors, []);
  console.log('PASS routing surfaces: edges, body, keyboard, both sections, three appearances, day/night and phone/desktop; eligibility and confirmation preserved; balances unchanged.');
} finally {
  await browser.close(); server.closeRealtimeConnections(); server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve())); db.close();
}
