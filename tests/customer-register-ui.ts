import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { customerRegisterFixture } from './helpers/customerRegisterFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';

const { db, admin, other, collector, accounts } = customerRegisterFixture();
const financialState = () => JSON.stringify(db.prepare('SELECT id,current_balance_units,ledger_next_sequence FROM customers ORDER BY id').all());
const before = financialState();
const server = createApp(db, loadConfig({ databasePath: ':memory:', publicOrigin: '', secureCookie: false, internetRequired: false }));
const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-gpu'] });
mkdirSync('artifacts/customer-register', { recursive: true });
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext({ viewport: { width: 1500, height: 950 }, reducedMotion: 'reduce' });
  await context.addCookies([{ name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base }]);
  await context.addInitScript(() => localStorage.setItem('abdo-shell-appearance', 'original'));
  const page = await context.newPage(), errors: string[] = [], writes: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) writes.push(request.url()); });
  await page.goto(base + '/erp');
  await expect(page.locator('.customer-card')).toHaveCount(100);
  const baseline = await page.locator('.customer-card').evaluateAll(cards => cards.map(card => ({
    id: card.getAttribute('data-customer-id'), name: card.querySelector('.customer-name-line')!.textContent,
    balance: card.querySelector('.customer-balance-amount')!.textContent, label: card.querySelector('.customer-card-label')!.textContent,
  })));
  const total = await page.locator('.debt-total-card').textContent();
  const appearance = page.locator('.shell-appearance-toggle');
  await appearance.click();
  await expect(appearance).toHaveAttribute('data-appearance', '03');
  const register = page.locator('.customer-accounts-register'), rows = register.locator('tbody tr');
  await expect(rows).toHaveCount(100);
  await expect(page.locator('.debt-ticker,.customer-register-heading,.customer-register-pin')).toHaveCount(0);
  const filters = page.locator('.customer-register-filter-panel .cockpit-account-filters');
  await expect(filters.getByRole('tab')).toHaveCount(2);
  const active = filters.getByRole('tab', { name: /^الكروت النشطة/ });
  const pending = filters.getByRole('tab', { name: /^صفر ينتظر المراجعة/ });
  await expect(active).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.compact-filters')).toHaveCount(0);
  const rowData = () => rows.evaluateAll(items => items.map(row => ({
    id: row.getAttribute('data-customer-id'), name: row.querySelector('.customer-register-open')!.textContent,
    balance: row.querySelector('.customer-register-balance b')!.textContent, label: row.querySelector('.customer-register-state')!.textContent,
  })));
  assert.deepEqual(await rowData(), baseline, 'Same ordered customers, amounts and age/credit/zero labels as cards');
  assert.equal(await page.locator('.debt-total-card').textContent(), total);
  assert.equal(writes.length, 0, 'Switching to the register is read only');
  for (const theme of ['light', 'dark']) for (const width of [1500, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 950 });
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false, `${theme}/${width}: no outer overflow`);
    assert.deepEqual(await rowData(), baseline);
    const geometry = await rows.evaluateAll(items => ({
      fonts: items.flatMap(row => [...row.querySelectorAll('td,.customer-register-open,.customer-register-state,.customer-register-balance b,.customer-register-balance small,.customer-register-unassigned,.customer-register-ledger')].map(el => getComputedStyle(el).fontSize)),
      heights: items.map(row => row.getBoundingClientRect().height),
      actions: items.every(row => row.querySelector('.customer-register-actions')!.lastElementChild?.textContent === 'فتح السجل'),
      reviewOrder: items.every(row => {
        const review = row.querySelector('.zero-review-status');
        const open = row.querySelector('.customer-register-ledger')!;
        if (!review) return !!row.querySelector('.customer-register-review');
        const reviewCell = review.closest('td')!, openCell = open.closest('td')!;
        const a = review.getBoundingClientRect(), b = open.getBoundingClientRect();
        return reviewCell !== openCell && reviewCell.cellIndex < openCell.cellIndex && a.left - b.right >= 12;
      }),
      states: items.map(row => {
        const state = row.querySelector('.customer-register-state')!;
        const box = state.getBoundingClientRect();
        const range = document.createRange(); range.selectNodeContents(state);
        const text = range.getBoundingClientRect();
        return { width: box.width, height: box.height, centered: Math.abs(box.left + box.width / 2 - text.left - text.width / 2) < 1 };
      }),
    }));
    assert.ok(geometry.fonts.every(size => size === '12px'), `${theme}/${width}: uniform register typography`);
    assert.ok(geometry.heights.every(height => Math.abs(height - geometry.heights[0]) < 1), `${theme}/${width}: matching row heights`);
    assert.ok(geometry.actions && geometry.reviewOrder, 'Zero review occupies its own column before the final open-ledger action');
    assert.ok(geometry.states.every(state => Math.abs(state.width - geometry.states[0].width) < 1 && state.height === 28 && state.centered), 'Status badges have equal dimensions and centered text');
    for (const owner of ['system', 'customer', 'zero']) {
      const amount = register.locator(`tr[data-balance-owner="${owner}"] .customer-register-balance`).first();
      await expect(amount).toBeVisible();
      const palette = theme === 'light' ? ['rgb(169, 42, 62)', 'rgb(21, 107, 77)', 'rgb(53, 68, 84)'] : ['rgb(255, 157, 169)', 'rgb(134, 221, 175)', 'rgb(224, 230, 237)'];
      await expect(amount).toHaveCSS('color', palette[['system', 'customer', 'zero'].indexOf(owner)]);
    }
    await page.screenshot({ path: `artifacts/customer-register/${theme}-${width}.png` });
  }
  await page.setViewportSize({ width: 1500, height: 950 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.locator('.load-more-cards').click();
  await expect(rows).toHaveCount(123);
  assert.equal(await page.locator('.debt-total-card').textContent(), total, 'Loading rows never changes section totals');
  const positive = accounts[0];
  const search = page.locator('.dashboard-search input');
  await search.fill(positive.name);
  await expect(rows).toHaveCount(1);
  await rows.first().locator('.customer-register-balance').click();
  await expect(page.locator('.ledger-panel')).toBeVisible();
  await expect(page.locator('.ledger-customer-title')).toContainText(positive.name);
  await page.locator('.ledger-panel').getByRole('button', { name: 'إغلاق السجل', exact: true }).click();
  await expect(page.locator('.ledger-panel')).toBeHidden();
  await search.fill('');
  await expect(rows).toHaveCount(100);
  const zero = rows.filter({ has: page.locator('.zero-review-status.pending') }).first();
  const zeroId = await zero.getAttribute('data-customer-id');
  await zero.locator('.customer-register-review').click({ position: { x: 2, y: 2 } });
  await expect(page.locator('.ledger-panel')).toBeHidden();
  assert.equal(Number(db.prepare('SELECT zero_review_pending FROM customers WHERE id=?').get(zeroId!)!.zero_review_pending), 1, 'Empty review-cell space neither reviews nor opens the ledger');
  await zero.locator('.zero-review-status.pending').click();
  await expect(page.locator('.ledger-panel')).toBeHidden();
  await expect.poll(() => Number(db.prepare('SELECT zero_review_pending FROM customers WHERE id=?').get(zeroId!)!.zero_review_pending)).toBe(0);
  assert.equal(financialState(), before, 'Reviewing zero cannot alter balances or transaction sequence');
  await expect(pending.locator('b')).toHaveText('39');
  await pending.click();
  await expect(rows).toHaveCount(39);
  await expect(active.locator('b')).toHaveText('83');
  await active.click();
  await expect(rows).toHaveCount(100);
  await page.locator('.load-more-cards').click();
  await expect(rows).toHaveCount(123);
  const reviewed = register.locator(`tr[data-customer-id="${zeroId}"]`);
  await expect(reviewed.locator('.zero-review-status.reviewed')).toBeVisible();
  const indexOfReviewed = await reviewed.evaluate(row => [...row.parentElement!.children].indexOf(row));
  const lastNonZero = await rows.evaluateAll(items => Math.max(...items.flatMap((row, index) => row.getAttribute('data-balance-owner') !== 'zero' ? [index] : [])));
  assert.ok(indexOfReviewed > lastNonZero, 'Reviewed zero remains below nonzero accounts in the active view');
  assert.equal(await page.locator('.debt-total-card').textContent(), total);
  await search.fill(positive.name);
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('.customer-register-pin')).toHaveCount(0);
  await page.locator('.routing-card').click();
  await rows.first().locator('.customer-register-balance').click();
  await expect(rows.first()).toHaveAttribute('data-selected', 'true');
  await rows.first().locator('.customer-register-date').click();
  await expect(rows.first()).not.toHaveAttribute('data-selected');
  await rows.first().locator('.customer-register-open').focus();
  await page.keyboard.press('Enter');
  await expect(rows.first()).toHaveAttribute('data-selected', 'true');
  await expect(page.locator('.ledger-panel')).toBeHidden();
  await page.locator('.routing-bar select').selectOption(collector.id);
  await page.getByRole('button', { name: 'تأكيد التوجيه', exact: true }).click();
  await expect(page.locator('.routing-bar')).toHaveCount(0);
  await expect(rows.first().locator('.cancel-assignment')).toBeVisible();
  assert.equal(db.prepare("SELECT assignee_user_id FROM debt_assignments WHERE customer_id=? AND status='active'").get(positive.id)!.assignee_user_id, collector.id);
  page.once('dialog', dialog => void dialog.accept());
  await rows.first().locator('.cancel-assignment').click();
  await expect(rows.first().locator('.customer-register-unassigned')).toBeVisible();
  assert.equal(Number(db.prepare("SELECT COUNT(*) n FROM debt_assignments WHERE customer_id=? AND status='active'").get(positive.id)!.n), 0);
  assert.equal(financialState(), before, 'Assignment and cancellation do not change balances');
  await search.fill('');
  await expect(rows).toHaveCount(100);
  await appearance.click();
  await expect(page.locator('.customer-card')).toHaveCount(100);
  await expect(register).toHaveCount(0);
  await appearance.click();
  await expect(page.locator('.customer-card')).toHaveCount(100);
  await expect(register).toHaveCount(0);
  await appearance.click();
  await expect(rows).toHaveCount(100);
  for (const title of ['قسم ديون الشركات', 'أمانات ليبية', 'أمانات مصرية']) {
    await page.locator('.sidebar nav').getByRole('button', { name: title, exact: true }).click();
    await expect(rows.first()).toBeVisible();
    await expect(page.locator('.customer-card')).toHaveCount(0);
  }
  await page.locator('.sidebar nav').getByRole('button', { name: 'قسم ديون العملاء', exact: true }).click();
  await expect(rows).toHaveCount(100);
  const reader = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  await reader.addCookies([{ name: 'abdo_session', value: createSession(db, other.id, '1', 12).token, url: base }]);
  await reader.addInitScript(() => {
    localStorage.setItem('abdo-shell-appearance', '03');
    localStorage.setItem('abdo-erp-active-section:fixture-other', 'customers');
  });
  const employeePage = await reader.newPage();
  await employeePage.goto(base + '/erp');
  await expect(employeePage.locator('.customer-accounts-register tbody tr').first()).toBeVisible();
  await expect(employeePage.locator('.customer-register-pin,.customer-accounts-register .zero-review-status,.cancel-assignment')).toHaveCount(0);
  assert.equal(financialState(), before);
  const globalSearch = page.getByRole('textbox', { name: 'البحث الموحد', exact: true });
  await globalSearch.fill(positive.name);
  await page.getByRole('button', { name: `عرض كارت ${positive.name}`, exact: true }).click();
  const highlighted = register.locator(`tr[data-customer-id="${positive.id}"]`);
  await expect(highlighted).toHaveAttribute('data-search-highlight', 'true');
  await expect(highlighted.locator('.customer-register-open')).toBeFocused();
  await expect(page.locator('.ledger-panel')).toBeHidden();
  await employeePage.locator('.dashboard-search input').fill(positive.name);
  await expect(employeePage.locator('.customer-accounts-register tbody tr')).toHaveCount(1);
  await highlighted.locator('.customer-register-open').click();
  await page.getByLabel('قيمة المعاملة', { exact: true }).fill('25');
  await page.getByRole('button', { name: 'اعتماد المعاملة', exact: true }).click();
  await expect.poll(() => Number(db.prepare('SELECT current_balance_units FROM customers WHERE id=?').get(positive.id)!.current_balance_units)).toBe(positive.amount + 25);
  await page.getByRole('button', { name: 'إغلاق السجل', exact: true }).click();
  const strip = (value: string) => value.replace(/[^0-9]/g, '');
  await expect.poll(async () => strip(await register.locator(`tr[data-customer-id="${positive.id}"] .customer-register-balance b`).innerText())).toBe(String(positive.amount + 25));
  await expect.poll(async () => strip(await employeePage.locator('.customer-register-balance b').innerText()), { timeout: 15000 }).toBe(String(positive.amount + 25));
  const expected = JSON.parse(before).map((row: { id: string; current_balance_units: number; ledger_next_sequence: number }) =>
    row.id === positive.id ? { ...row, current_balance_units: row.current_balance_units + 25, ledger_next_sequence: row.ledger_next_sequence + 1 } : row);
  assert.deepEqual(JSON.parse(financialState()), expected, 'Only the single intentional synthetic ledger write changes financial state');
  assert.equal(writes.filter(url => url.endsWith(`/api/customers/${positive.id}/transactions`)).length, 1, 'One existing ledger save, no duplicate posting');
  assert.deepEqual(errors, []);
  console.log('PASS register: 123 accounts, matching balances, two filters and retained reviewed zeros, no ticker/pins/title, uniform text/row heights, review before final ledger action, routing/cancellation, search/highlight, one ledger save and two-session sync, original/third appearances and other sections preserved. Eight theme/viewport states. Synthetic data only.');
} finally {
  await browser.close(); server.closeRealtimeConnections(); server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve())); db.close();
}
