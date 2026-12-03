import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { customerRegisterFixture } from './helpers/customerRegisterFixture.ts';
import { createCustomer, addCustomerTransaction } from '../src/server/domain/customers.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { MAX_PRECISE_WHOLE_UNITS } from '../src/server/domain/customerMoney.ts';

const { db, admin } = customerRegisterFixture(6);
const sections = [
  ['customers', 'قسم ديون العملاء', 'customer', 'customer_debts', 'د.ل'],
  ['companies', 'قسم ديون الشركات', 'company', 'company_debts', 'د.ل'],
  ['libyan-deposits', 'أمانات ليبية', 'depositLyd', 'libyan_deposits', 'د.ل'],
  ['egyptian-deposits', 'أمانات مصرية', 'depositEgp', 'egyptian_deposits', 'ج.م'],
] as const;
for (const [section, , kind, key] of sections) {
  for (const [index, amount] of [MAX_PRECISE_WHOLE_UNITS, -1234567, 0].entries()) {
    const result = createCustomer(db, admin, {
      name: `حساب اختبار طويل للتأكد من ظهور الاسم بالكامل ${section} ${index}`,
      openingBalance: Math.max(amount, 0), requestId: `${section}-large-${index}`,
    }, 'test', kind);
    const id = String((result.body.customer as { id: string }).id);
    if (amount < 0) addCustomerTransaction(db, admin, id, {
      requestId: `${section}-negative`, expectedVersion: 1, type: 'payment', inputValue: -amount,
    }, 'test', kind);
  }
  db.prepare('UPDATE customers SET zero_review_pending=1 WHERE current_balance_units=0 AND section_key=?').run(key);
}
const snapshot = () => JSON.stringify(db.prepare('SELECT id,current_balance_units,ledger_next_sequence FROM customers ORDER BY id').all());
const before = snapshot();
const server = createApp(db, loadConfig({ databasePath: ':memory:', publicOrigin: '', secureCookie: false, internetRequired: false }));
const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-gpu'] });
mkdirSync('artifacts/shared-account-register', { recursive: true });
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext({ viewport: { width: 1500, height: 950 }, reducedMotion: 'reduce' });
  await context.addCookies([{ name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base }]);
  await context.addInitScript(() => localStorage.setItem('abdo-shell-appearance', 'original'));
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base + '/erp');
  for (const [section, title, , , currency] of sections) {
    await page.locator('.sidebar nav').getByRole('button', { name: title, exact: true }).click();
    const cards = page.locator('.customer-card');
    await expect(cards.first()).toBeVisible();
    const baseline = await cards.evaluateAll(items => items.map(card => ({
      id: card.getAttribute('data-customer-id'), owner: card.getAttribute('data-balance-owner'),
      name: card.querySelector('.customer-name-line')!.textContent,
      amount: card.querySelector('.customer-balance-amount')!.textContent,
      state: card.querySelector('.customer-card-label')!.textContent,
    })));
    const total = await page.locator('.debt-total-card').innerText();
    await page.locator('.shell-appearance-toggle').click();
    const register = page.locator('.customer-accounts-register'), rows = register.locator('tbody tr');
    await expect(register).toHaveAttribute('data-section', section);
    await expect(rows).toHaveCount(baseline.length);
    assert.deepEqual(await rows.evaluateAll(items => items.map(row => ({
      id: row.getAttribute('data-customer-id'), owner: row.getAttribute('data-balance-owner'),
      name: row.querySelector('.customer-register-open')!.textContent,
      amount: row.querySelector('.customer-register-balance b')!.textContent,
      state: row.querySelector('.customer-register-state')!.textContent,
    }))), baseline, `${section}: same order, signs, values, state labels as original`);
    assert.equal(await page.locator('.debt-total-card').innerText(), total);
    await expect(page.locator('.compact-filters,.pin-customer,.debt-ticker')).toHaveCount(0);
    await expect(page.locator('.customer-register-filter-panel [role=tab]')).toHaveCount(2);
    const assigned = section === 'customers' || section === 'companies';
    assert.equal(await register.locator('.customer-register-assignment').count(), assigned ? baseline.length : 0);
    await expect(page.locator('.routing-card')).toHaveCount(assigned ? 1 : 0);
    if (section === 'egyptian-deposits') await expect(page.locator('.exchange-rate-card')).toBeVisible();
    for (const theme of ['light', 'dark']) for (const width of [1500, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 950 });
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `artifacts/shared-account-register/${section}-${theme}-${width}.png` });
      const overflow = await page.evaluate(() => [...document.querySelectorAll('.workspace,.debts-toolbar,.debt-total-card,.active-cards-card,.cockpit-account-filters,.content-card,.customer-accounts-register')].map(el => ({ class: el.className, width: el.getBoundingClientRect().width, scroll: el.scrollWidth, left: el.getBoundingClientRect().left })));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false, `${section}/${theme}/${width}: no outer overflow ${JSON.stringify(overflow)}`);
      const geometry = await rows.evaluateAll(items => items.flatMap(row => [...row.querySelectorAll('.customer-register-open,.customer-register-state,.customer-register-balance,.customer-register-date')].map(el => ({
        text: el.textContent, fits: el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
      }))));
      assert.ok(geometry.every(el => el.fits), `${section}/${theme}/${width}: all names, status labels, dates and maximum permitted amounts fit: ${JSON.stringify(geometry.filter(el => !el.fits))}`);
      for (const owner of ['system', 'customer', 'zero']) {
        const color = theme === 'light' ? ['rgb(169, 42, 62)', 'rgb(21, 107, 77)', 'rgb(53, 68, 84)'] : ['rgb(255, 157, 169)', 'rgb(134, 221, 175)', 'rgb(224, 230, 237)'];
        await expect(register.locator(`tr[data-balance-owner="${owner}"] .customer-register-balance`).first()).toHaveCSS('color', color[['system', 'customer', 'zero'].indexOf(owner)]);
      }
      assert.ok((await register.locator('.customer-register-balance small').allTextContents()).every(text => text === currency));
      await page.screenshot({ path: `artifacts/shared-account-register/${section}-${theme}-${width}.png` });
    }
    await page.setViewportSize({ width: 1500, height: 950 });
    const zero = register.locator('tr').filter({ has: page.locator('.zero-review-status.pending') }).first();
    const id = await zero.getAttribute('data-customer-id');
    await zero.locator('.zero-review-status.pending').click();
    await expect.poll(() => Number(db.prepare('SELECT zero_review_pending FROM customers WHERE id=?').get(id!)!.zero_review_pending)).toBe(0);
    await expect(page.locator('.ledger-panel')).toBeHidden();
    const pending = page.locator('.customer-register-filter-panel').getByRole('tab', { name: /^صفر ينتظر المراجعة/ });
    await pending.click();
    await expect(register.locator(`tr[data-customer-id="${id}"]`)).toHaveCount(0);
    await page.locator('.customer-register-filter-panel').getByRole('tab', { name: /^الكروت النشطة/ }).click();
    await expect(register.locator(`tr[data-customer-id="${id}"] .zero-review-status.reviewed`)).toBeVisible();
    await rows.first().locator('.customer-register-ledger').click();
    await expect(page.locator('.ledger-panel')).toBeVisible();
    await page.getByRole('button', { name: 'إغلاق السجل', exact: true }).click();
    assert.equal(snapshot(), before, `${section}: presentation, ledger opening and zero review leave all financial values untouched`);
    // Return through cockpit to original before comparing the next section.
    await page.locator('.shell-appearance-toggle').click();
    await expect(page.locator('.customer-card').first()).toBeVisible();
    await page.locator('.shell-appearance-toggle').click();
    await expect(page.locator('.customer-card').first()).toBeVisible();
  }
  assert.deepEqual(errors, []);
  console.log('PASS four account registers: original parity, section currency/signs/labels, routing applicability, rate control, pending/reviewed zero, ledger actions, long names and maximum permitted amounts, 32 theme/viewport states, no financial changes. Synthetic database only.');
} finally {
  await browser.close(); server.closeRealtimeConnections(); server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve())); db.close();
}
