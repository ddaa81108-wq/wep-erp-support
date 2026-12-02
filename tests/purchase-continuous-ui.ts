import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { purchaseContinuousFixture } from './helpers/purchaseContinuousFixture.ts';
import { createPurchaseEntry } from '../src/server/domain/purchaseEntryCommands.ts';
import { reconcileFinancials } from '../src/server/domain/financialReconciliation.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { assertContinuousPresentation } from './helpers/purchaseContinuousPresentation.ts';

const { db, actor, read, input } = purchaseContinuousFixture();
for (let i = 0; i < 138; i++)
  createPurchaseEntry(db, actor, 'al_bayan', input(100 + i, i % 5, i % 3), 'fixture', true);
// Dates are only synthetic test input. Legacy day boundaries deliberately differ.
const rows = read('al_bayan', null, 200).entries;
for (let i = 0; i < rows.length; i++)
  db.prepare('UPDATE purchase_entries SET created_at=? WHERE id=?').run(
    i < 100 ? '2026-09-01T10:00:00.000Z' : new Date().toISOString(),
    rows[i].id,
  );
const initial = read(),
  initialDebt = initial.registerTotals.remainingUnits;
const dayCount = db.prepare('SELECT COUNT(*) n FROM purchase_days').get()!.n;
const server = createApp(
  db,
  loadConfig({
    databasePath: ':memory:',
    publicOrigin: '',
    internetRequired: false,
    secureCookie: false,
    purchaseContinuous: true,
  }),
);
const browser = await chromium.launch({
  channel: process.env.ABDO_TEST_BROWSER_CHANNEL || undefined,
  args: ['--disable-gpu'],
  timeout: 30_000,
});
mkdirSync('artifacts/purchase-continuous', { recursive: true });
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  await context.addCookies([
    { name: 'abdo_session', value: createSession(db, actor.id, '1', 12).token, url: base },
  ]);
  const page = await context.newPage(),
    errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => void dialog.accept());
  await page.addInitScript(() => localStorage.setItem('abdo-shell-appearance', 'cockpit'));
  await page.goto(base + '/erp');
  await page.getByRole('button', { name: 'قسم المشتريات', exact: true }).click();
  const section = page.locator('.purchase-continuous');
  await expect(section).toBeVisible();
  await expect(section.locator('.finalize,.purchase-day-divider')).toHaveCount(0);
  await expect(section.locator('.purchase-row')).toHaveCount(100);
  await expect
    .poll(() =>
      section
        .locator('.purchase-register')
        .evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop),
    )
    .toBeLessThan(5);
  const beforeFooter = await section.locator('.purchase-register-grand-total').innerText();
  await expect(section.locator('.purchase-total-count')).toHaveText('140');
  await expect(section.locator('.purchase-metrics,.purchase-periods')).toHaveCount(0);
  await expect(section.locator('.purchase-continuous-footer')).toHaveCount(1);
  await expect(section.getByText('إجمالي القيمة · ج.م', { exact: true })).toHaveCount(1);
  await expect(section.getByText('إجمالي المستهلك · ج.م', { exact: true })).toHaveCount(0);
  assert.ok(
    (await section.locator('.purchase-workbar').boundingBox())!.y >=
      (await section.locator('.purchase-register').boundingBox())!.y +
        (await section.locator('.purchase-register').boundingBox())!.height -
        2,
  );
  assert.equal(await section.locator('.purchase-register-grand-total').innerText(), beforeFooter);
  await section.getByRole('button', { name: 'تحميل معاملات أقدم', exact: true }).click();
  await expect(section.locator('.purchase-row')).toHaveCount(140);
  await expect(section.getByText('رصيد البداية · د.ل', { exact: true })).toHaveCount(0);
  assert.equal(read().continuous!.openingDebtUnits, 1000, 'hidden opening remains included exactly once');
  assert.equal(await section.locator('.purchase-register-grand-total').innerText(), beforeFooter);
  const old = section.locator('.purchase-row').first();
  const oldVersion = read('al_bayan', null, 200).entries[0].version;
  await old.locator('.purchase-type-text').click();
  await expect(page.getByRole('listbox', { name: 'اقتراحات نوع المعاملة' })).toBeVisible();
  assert.equal(
    read('al_bayan', null, 200).entries[0].version,
    oldVersion,
    'opening type suggestions must not save',
  );
  const historical = section
    .locator('.purchase-inline-editor')
    .filter({ hasNot: page.locator('[data-new-value]') });
  await historical.getByLabel('القيمة ج.م', { exact: true }).fill('400');
  await historical.getByRole('button', { name: 'اعتماد الصف', exact: true }).click();
  await expect(section.locator('.purchase-inline-editor')).toHaveCount(1);
  assert.equal(read().registerTotals.remainingUnits, initialDebt + 100);
  // A second authenticated session must see the committed write through the real event channel.
  const otherContext = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  await otherContext.addCookies([
    { name: 'abdo_session', value: createSession(db, actor.id, '1', 12).token, url: base },
  ]);
  const otherPage = await otherContext.newPage();
  await otherPage.goto(base + '/erp');
  await otherPage.getByRole('button', { name: 'قسم المشتريات', exact: true }).click();
  await expect(otherPage.locator('.purchase-total-count')).toHaveText('140');
  const editor = section.locator('.purchase-inline-editor');
  await editor.getByRole('combobox', { name: 'اختيار نوع المعاملة' }).click();
  await page.screenshot({ path: 'artifacts/purchase-continuous/type-options.png' });
  await page.getByRole('option', { name: 'القاهرة', exact: true }).click();
  await expect(editor.getByRole('combobox')).toHaveValue('القاهرة');
  await editor.getByRole('combobox').fill('القاهرة');
  await editor.getByRole('combobox').press('Enter');
  await expect(editor.getByRole('combobox')).toHaveValue('القاهرة');
  assert.equal(read().continuous!.periods.all.count, 140);
  await editor.getByRole('button', { name: 'تبديل عملية الحساب' }).click();
  await expect(editor.getByRole('button', { name: 'تبديل عملية الحساب' })).toHaveText('×');
  await editor.getByRole('button', { name: 'تبديل عملية الحساب' }).click();
  let loseConfirmation = true;
  await page.route(base + '/api/purchases/al_bayan', async (route) => {
    if (route.request().method() === 'POST' && loseConfirmation) {
      loseConfirmation = false;
      await route.fetch();
      await route.abort('failed');
    } else await route.continue();
  });
  await editor.getByLabel('القيمة ج.م', { exact: true }).fill('1000000');
  await editor.getByLabel('سعر الصرف', { exact: true }).fill('5.225');
  await editor.getByLabel('المسدد', { exact: true }).fill('999999');
  await editor.getByLabel('مستهلك فودافون', { exact: true }).fill('999999');
  await expect(editor.locator('.calculated').first()).toHaveText('191,388');
  await editor.getByRole('button', { name: 'اعتماد الصف', exact: true }).click();
  await expect(otherPage.locator('.purchase-total-count')).toHaveText('141');
  await expect(editor.getByLabel('القيمة ج.م', { exact: true })).toHaveValue('1000000');
  await editor.getByRole('button', { name: 'اعتماد الصف', exact: true }).click();
  await expect(editor.getByLabel('القيمة ج.م', { exact: true })).toHaveValue('');
  assert.equal(
    read().continuous!.periods.all.count,
    141,
    'lost confirmation retry must not create a second transaction',
  );
  const afterSave = read();
  await expect(section.locator('.purchase-footer-fx b')).toHaveText(
    new Intl.NumberFormat('en-US').format(afterSave.registerTotals.vodafoneRemainingUnits),
  );
  await expect(section.locator('.purchase-footer-fx')).toHaveClass(/liability/);
  assert.equal(afterSave.registerTotals.remainingUnits, initialDebt + 100 + 191388 - 999999);
  await expect(section.locator('.purchase-row .purchase-running-balance').last()).toHaveText(
    new Intl.NumberFormat('en-US').format(afterSave.registerTotals.remainingUnits),
  );
  await page.reload();
  await expect(section).toBeVisible();
  await expect(section.locator('.purchase-total-count')).toHaveText('141');
  await expect
    .poll(() =>
      section
        .locator('.purchase-register')
        .evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop),
    )
    .toBeLessThan(5);
  await section.locator('.purchase-register').hover();
  await page.mouse.wheel(0, -500);
  await expect
    .poll(() =>
      section
        .locator('.purchase-register')
        .evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop),
    )
    .toBeGreaterThan(100);
  const readingPosition = await section.locator('.purchase-register').evaluate((el) => el.scrollTop);
  await page.waitForTimeout(200);
  assert.ok(
    Math.abs((await section.locator('.purchase-register').evaluate((el) => el.scrollTop)) - readingPosition) <
      5,
    'summary selection preserves deliberate history position',
  );
  const checkpoint = JSON.stringify(read());
  for (const appearance of ['cockpit', 'original', '03']) {
    // Use the application toggle, since init scripts intentionally establish the initial cockpit only.
    const appearanceButton = page.locator('.shell-appearance-toggle');
    await page.setViewportSize({ width: 1500, height: 1000 });
    if (await page.locator('.sidebar-reveal').isVisible()) await page.locator('.sidebar-reveal').click();
    for (let i = 0; (await appearanceButton.getAttribute('data-appearance')) !== appearance && i < 3; i++)
      await appearanceButton.click();
    await expect(appearanceButton).toHaveAttribute('data-appearance', appearance);
    for (const theme of ['light', 'dark'])
      for (const width of [1500, 1024, 390, 320]) {
        if (
          width <= 900 &&
          (page.viewportSize()?.width ?? 0) > 900 &&
          (await page.locator('.sidebar-hide-button').isVisible())
        )
          await page.locator('.sidebar-hide-button').click();
        await page.setViewportSize({ width, height: 1000 });
        if (width > 900 && (await page.locator('.sidebar-reveal').isVisible()))
          await page.locator('.sidebar-reveal').click();
        await page.evaluate((theme) => {
          document.documentElement.dataset.theme = theme;
        }, theme);
        await assertContinuousPresentation(page, appearance, theme, width);
        await expect(section.locator('.finalize,.purchase-day-divider')).toHaveCount(0);
        await expect(section.locator('.purchase-register-grand-total')).toContainText(
          new Intl.NumberFormat('en-US').format(afterSave.registerTotals.remainingUnits),
        );
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2),
          false,
          `page overflow: ${appearance}/${theme}/${width}`,
        );
        if (appearance === 'cockpit' && width !== 1024)
          await section.locator('.purchase-register').evaluate((el) => {
            el.scrollTop = el.scrollHeight;
          });
        if (appearance === 'cockpit' && width <= 900) {
          assert.ok(
            await section
              .locator('.purchase-row')
              .last()
              .evaluate((el) => el.getBoundingClientRect().height < 70),
            'phone register rows must stay compact',
          );
          assert.ok(
            await section
              .locator('.purchase-date-cell time')
              .last()
              .evaluate(
                (el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().height < 26,
              ),
            'date, weekday and time remain horizontal',
          );
        }
        if (appearance === 'cockpit' && width !== 1024)
          await page.screenshot({ path: `artifacts/purchase-continuous/${theme}-${width}.png` });
      }
  }
  assert.equal(JSON.stringify(read()), checkpoint, 'layout and summaries must not change finance');
  await page.setViewportSize({ width: 390, height: 1000 });
  const phoneType = section.getByRole('combobox', { name: 'اختيار نوع المعاملة' });
  await phoneType.click();
  const phoneList = page.getByRole('listbox', { name: 'اقتراحات نوع المعاملة' });
  const listBox = await phoneList.boundingBox();
  assert.ok(
    listBox &&
      listBox.x >= 0 &&
      listBox.y >= 0 &&
      listBox.x + listBox.width <= 390 &&
      listBox.y + listBox.height <= 1000,
    'phone suggestions stay within viewport',
  );
  await page.getByRole('option', { name: 'بنوك', exact: true }).click();
  await expect(phoneType).toHaveValue('بنوك');
  await phoneType.click();
  await page.getByRole('option', { name: 'فودافون كاش', exact: true }).click();
  assert.equal(JSON.stringify(read()), checkpoint, 'type selection alone never writes finance');
  await page.setViewportSize({ width: 1500, height: 1000 });
  await section.getByRole('button', { name: 'سمسم', exact: true }).click();
  await expect(section.locator('.purchase-row')).toHaveCount(0);
  await expect(section.locator('.purchase-register-grand-total .purchase-total-remaining')).toHaveText('0');
  await section.getByRole('button', { name: 'البيان', exact: true }).click();
  await expect(section.locator('.purchase-total-count')).toHaveText('141');
  const last = section.locator('.purchase-row').last();
  await last.getByRole('button', { name: 'حذف', exact: true }).click();
  await expect(section.locator('.purchase-total-count')).toHaveText('140');
  assert.equal(read().registerTotals.remainingUnits, initialDebt + 100);
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) n FROM purchase_days d JOIN purchase_merchants m ON m.id=d.merchant_id WHERE m.merchant_key='al_bayan'",
      )
      .get()!.n,
    dayCount,
  );
  assert.equal(reconcileFinancials(db).status, 'matched');
  assert.deepEqual(errors, []);
  console.log(
    'PASS continuous purchases: 140 legacy/current rows, exact paging, old edit, million/six-digit save with lost-response retry once, two-session realtime, delete/reload at latest, retained history position, independent merchant, 24 appearance/theme/viewport states, no carry writes and zero reconciliation differences. Synthetic DB only.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
