import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';
import { accountCardFixture } from './helpers/accountCardFixture.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { assignCustomers } from '../src/server/domain/collections.ts';

// Isolated presentation regression: never connect to installed company data.
const { db, admin, accounts } = accountCardFixture(24);
db.prepare('UPDATE users SET display_name=? WHERE id=?').run('أحمد محمد عبد الرحمن — موظف التحصيل التجريبي', admin.id);
db.prepare('UPDATE customers SET name=? WHERE id=?').run('شركة محمد عبد الرحمن وشركاه للتجارة والاستيراد والتوزيع', accounts.find(account => account.section === 'customers' && account.balance > 0)!.id);
db.prepare("INSERT OR REPLACE INTO user_permissions(user_id,permission,allowed,updated_at) VALUES(?,'collections.write',1,?)").run(admin.id, new Date().toISOString());
assignCustomers(db, admin, { customerIds: [accounts.find(account => account.section === 'customers' && account.balance > 0)!.id], assigneeUserId: admin.id }, 'ceramic-preview');
assignCustomers(db, admin, { section: 'companies', customerIds: [accounts.find(account => account.section === 'companies' && account.balance > 0)!.id], assigneeUserId: admin.id }, 'ceramic-preview');
db.prepare('UPDATE customers SET zero_review_pending=1 WHERE current_balance_units=0').run();
const balances = db.prepare('SELECT id,current_balance_units,version FROM customers ORDER BY id').all();
const server = createApp(db, loadConfig({ databasePath: ':memory:', publicOrigin: '', internetRequired: false, secureCookie: false }));
const browser = await chromium.launch();
const output = 'artifacts/customer-ceramic';
mkdirSync(output, { recursive: true });
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' });
  await context.addCookies([{ name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base }]);
  await context.addInitScript(() => localStorage.setItem('abdo-shell-appearance', 'cockpit'));
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base + '/erp');
  for (const [section, title] of [['customers', 'قسم ديون العملاء'], ['companies', 'قسم ديون الشركات'], ['libyan-deposits', 'أمانات ليبية'], ['egyptian-deposits', 'أمانات مصرية']] as const) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.locator('.sidebar nav').getByRole('button', { name: title, exact: true }).click();
  const sectionAccount = accounts.filter(account => account.section === section).at(-1)!;
  await expect(page.locator(`.workspace.section-${section} .customer-card[data-customer-id="${sectionAccount.id}"]`)).toBeVisible();
  await expect(page.locator('.customer-card').first()).toBeVisible();
  const sectionKey = { customers: 'customer_debts', companies: 'company_debts', 'libyan-deposits': 'libyan_deposits', 'egyptian-deposits': 'egyptian_deposits' }[section];
  const count = Number(db.prepare('SELECT COUNT(*) n FROM customers WHERE section_key=? AND deleted_at IS NULL').get(sectionKey)!.n);
  await expect(page.locator('.customer-card')).toHaveCount(count);
  const totals = await page.locator('.debt-total-card').textContent();
  const pin = page.locator('.pin-customer').first();
  const originalLabels = await page.locator('.customer-card-label').allTextContents();
  const assignmentPositions = new Map<number, { x: number; y: number; width: number; height: number }>();
  async function assertNoOverlap(context: string) {
    // Theme/viewport changes must finish painting before measuring CSS geometry.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect.poll(() => page.locator('.customer-card').evaluateAll(cards => cards.flatMap(card => {
      const elements = [...card.querySelectorAll('.customer-balance-state,.customer-card-label,.customer-name-line,.customer-card-main>b,.customer-last-movement,.zero-review-status,.customer-assignee-badge')]
        .map(el => ({ name: el.className || el.tagName, box: el.getBoundingClientRect() }))
        .filter(item => item.box.width > 0 && item.box.height > 0);
      const problems: string[] = [];
      for (let i = 0; i < elements.length; i++) for (let j = i + 1; j < elements.length; j++) {
        const a = elements[i], b = elements[j];
        if (Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 1 && Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 1) problems.push(`${card.getAttribute('data-customer-id')}: ${a.name} / ${b.name}; ${JSON.stringify({a:a.box,b:b.box,padding:getComputedStyle(card.querySelector('.customer-card-main')!).paddingTop,status:!!card.querySelector('.customer-card-status-row')})}`);
      }
      return problems;
    })), { message: `No overlapping card content: ${context}`, timeout: 5000 }).toEqual([]);
  }
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const width of [2000, 1600, 1280, 1024, 800, 768, 430, 390, 360, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.evaluate(() => document.fonts.ready);
      await expect(pin).toBeHidden();
      await expect(page.locator('.customer-card')).toHaveCount(count);
      assert.equal(await page.locator('.debt-total-card').textContent(), totals);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false, `Page fits ${theme}/${width}`);
      await expect(page.locator('.customer-balance-state')).toHaveCount(0);
      assert.deepEqual(await page.locator('.customer-card-label').allTextContents(), originalLabels, 'Original balance/age wording retained without an extra label');
      const red = ['rgb(167, 37, 53)', 'rgb(177, 38, 59)'], green = ['rgb(18, 98, 71)', 'rgb(19, 114, 79)'];
      const navyCustomer = section === 'customers' && theme === 'dark';
      const system = navyCustomer ? ['rgb(255, 161, 173)', red[1]] : section === 'egyptian-deposits' ? green : red;
      const customer = navyCustomer ? ['rgb(137, 224, 183)', green[1]] : section === 'egyptian-deposits' ? red : green;
      const zeroInk = navyCustomer ? 'rgb(237, 240, 245)' : 'rgb(39, 45, 43)';
      await expect(page.locator('.customer-card-main>b>small').first()).toHaveText(section === 'egyptian-deposits' ? 'ج.م' : 'د.ل');
      for (const [owner, color, stateColor] of [['system', ...system], ['customer', ...customer], ['zero', zeroInk, 'rgb(53, 59, 64)']]) {
        const card = page.locator(`.customer-card[data-balance-owner='${owner}']`).first();
        await expect(card.locator('.customer-balance-amount')).toHaveCSS('color', color);
        await expect(card).toHaveCSS('border-top-color', 'rgb(20, 41, 67)');
        assert.ok((await card.evaluate(el => getComputedStyle(el).boxShadow)).includes('rgb(27, 48, 75)'), 'Same navy frame in day and night');
        const paper = await card.evaluate(el => getComputedStyle(el).backgroundImage);
        if (navyCustomer) {
          assert.equal(paper, 'none');
          await expect(card).toHaveCSS('background-color', 'rgb(16, 36, 59)');
        } else {
          assert.ok(paper.includes('linear-gradient'));
          if (section === 'customers') {
            assert.ok(paper.includes('rgb(243, 238, 225)') && paper.includes('rgb(232, 223, 202)'), 'Approved warm ivory by day');
          } else assert.ok(!paper.includes('rgb(243, 238, 225)'), 'Other sections retain their own card backgrounds');
        }
        const state = card.locator('.customer-card-label');
        await expect(state).toBeVisible();
        await expect(state).toHaveCSS('color', 'rgb(255, 255, 255)');
        await expect(state).toHaveCSS('background-color', stateColor);
        assert.equal(await card.evaluate(el => getComputedStyle(el, '::after').display), 'none', 'No colored line above the ceramic card');
      }
      const review = page.locator('.zero-review-status.pending').first();
      const rect = await review.boundingBox();
      assert.ok(rect && rect.width >= (width <= 900 ? 44 : 38) && rect.height >= (width <= 900 ? 44 : 38));
      await expect(review.locator('svg')).toHaveCSS('width', '25px');
      const assigned = page.locator('.customer-card.has-assignee').first();
      if (section === 'customers' || section === 'companies') {
      const badgeBox = await assigned.locator('.customer-assignee-badge').boundingBox();
      const nameBox = await assigned.locator('.customer-name-line').boundingBox();
      const cardBox = await assigned.boundingBox();
      assert.ok(badgeBox && nameBox && cardBox && badgeBox.y + badgeBox.height <= nameBox.y && cardBox.height <= 151, `Assignment fits compact card (1px rounding tolerance): ${section}/${theme}/${width} ${JSON.stringify({badgeBox,nameBox,cardBox})}`);
      assert.ok(badgeBox && cardBox);
      const placement = { x: badgeBox.x - cardBox.x, y: badgeBox.y - cardBox.y, width: badgeBox.width, height: badgeBox.height };
      if (theme === 'light') assignmentPositions.set(width, placement);
      else assert.deepEqual(placement, assignmentPositions.get(width), `Employee badge retains its daytime placement: ${width}`);
      }
      await assertNoOverlap(`${section}/${theme}/${width}`);
      await page.screenshot({ path: `${output}/${section}-${theme}-${width}.png`, fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  const card = page.locator('.customer-card[data-balance-owner="zero"]').first();
  const id = await card.getAttribute('data-customer-id');
  await card.locator('.zero-review-status.pending').click();
  await expect(page.locator(`[data-customer-id="${id}"] .zero-review-status.reviewed`)).toBeVisible();
  await expect(page.locator('.ledger-panel')).toBeHidden();
  await expect(page.locator('.customer-card')).toHaveCount(count);
  if (section === 'customers' || section === 'companies') {
  await page.locator('.routing-card').click();
  for (const theme of ['light', 'dark']) for (const width of [1600, 390, 320]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await page.setViewportSize({ width, height: 1000 });
    await assertNoOverlap(`routing/${theme}/${width}`);
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  const routed = page.locator('.customer-card[data-routing-selectable]').first();
  await routed.locator('.customer-card-main').click();
  await expect(routed).toHaveClass(/selected-routing/);
  await page.locator('.routing-card').click();
  await expect(page.locator('.routing-bar')).toBeHidden();
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  const appearance = page.getByRole('button', { name: 'تبديل تنسيق الأشرطة', exact: true });
  for (const expected of ['original', '03', 'cockpit']) {
    await appearance.click();
    await expect(appearance).toHaveAttribute('data-appearance', expected);
    if (expected !== 'cockpit') {
      await expect(pin).toBeVisible();
      await expect(page.locator('.customer-balance-state')).toHaveCount(0);
      assert.equal(await page.locator('.customer-card').first().evaluate(el => getComputedStyle(el).getPropertyValue('--ceramic-paper')), '');
    }
  }
  }
  assert.deepEqual(db.prepare('SELECT id,current_balance_units,version FROM customers ORDER BY id').all(), balances);
  assert.deepEqual(errors, []);
  console.log('PASS: 4 ceramic sections × 2 themes × 10 widths; original section currencies/labels/Egyptian ownership palette; no overlaps; zero review and debt routing; unchanged balances/totals and original appearances.');
} finally {
  await browser.close(); server.closeRealtimeConnections(); server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve())); db.close();
}
