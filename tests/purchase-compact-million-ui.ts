import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { collectionFixture } from './helpers/collectionFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { listPurchases } from '../src/server/domain/purchaseQueries.ts';
import { createPurchaseEntry } from '../src/server/domain/purchaseEntryCommands.ts';
import { setPurchaseOpening } from '../src/server/domain/purchaseDayCommands.ts';

const { db, admin } = collectionFixture();
admin.displayName = 'محمد عبدالرحمن عبدالله — موظف تجريبي';
db.prepare('UPDATE users SET display_name=? WHERE id=?').run(admin.displayName, admin.id);
let purchase = listPurchases(db, admin, 'al_bayan', null, null);
setPurchaseOpening(
  db,
  admin,
  'al_bayan',
  { expectedDayVersion: purchase.day.version, previousDebtUnits: 7000, previousVodafoneUnits: 5000 },
  'test',
);
for (const [index, values] of [
  { egpValueUnits: 1_000_000, exchangeRate: '5.225', paidUnits: 999999, vodafoneConsumedUnits: 999999 },
  { egpValueUnits: 1_000_000, exchangeRate: '1', paidUnits: 999999, vodafoneConsumedUnits: 999999 },
  { egpValueUnits: 1_000_000, exchangeRate: '5.225', paidUnits: 0, vodafoneConsumedUnits: 0 },
].entries()) {
  purchase = listPurchases(db, admin, 'al_bayan', null, null);
  createPurchaseEntry(
    db,
    admin,
    'al_bayan',
    {
      requestId: `million-layout-${index}`,
      expectedDayVersion: purchase.day.version,
      itemCode: 'custom',
      itemLabel: 'توريد بضائع ومستلزمات تشغيل — اختبار مليون',
      calculationMode: 'divide',
      ...values,
    },
    'test',
  );
}
const financialState = () => JSON.stringify(db.prepare('SELECT * FROM purchase_entries ORDER BY id').all());
const before = financialState();
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', internetRequired: false, secureCookie: false, publicOrigin: '' }),
);
const browser = await chromium.launch();
mkdirSync('artifacts/purchase-compact-million', { recursive: true });
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    reducedMotion: 'reduce',
  });
  await context.addCookies([
    { name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base },
  ]);
  await context.addInitScript(() => localStorage.setItem('abdo-shell-appearance', 'cockpit'));
  const page = await context.newPage(),
    errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + '/erp');
  await page.locator('.sidebar nav').getByRole('button', { name: 'قسم المشتريات', exact: true }).click();
  await expect(page.locator('.purchase-row')).toHaveCount(3);
  await page.evaluate(() => document.fonts.ready);
  for (const theme of ['light', 'dark'])
    for (const viewport of [
      { width: 1920, height: 1080 },
      { width: 1600, height: 1000 },
      { width: 1366, height: 768 },
      { width: 1024, height: 768 },
      { width: 390, height: 844 },
      { width: 320, height: 700 },
    ]) {
      await page.setViewportSize(viewport);
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      const failures = await page
        .locator('.purchase-register .purchase-row>span[dir=ltr]')
        .evaluateAll((nodes) =>
          nodes.flatMap((el) => {
            const style = getComputedStyle(el),
              ctx = document.createElement('canvas').getContext('2d')!;
            ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            const text = el.textContent?.trim() ?? '',
              available = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            const needed =
              ctx.measureText(text).width +
              Math.max(0, text.length - 1) * (parseFloat(style.letterSpacing) || 0);
            return needed > available + 1 ? [{ text, available, needed }] : [];
          }),
        );
      assert.deepEqual(
        failures,
        [],
        `${theme}/${viewport.width}: full row numbers fit without truncation or wrapping`,
      );
      await expect(page.locator('.purchase-divider-value').first()).toHaveText('7,000');
      for (const label of ['القيمة ج.م', 'سعر الصرف', 'المسدد', 'مستهلك فودافون']) {
        const input = page
          .locator('.purchase-inline-editor')
          .getByRole('textbox', { name: label, exact: true });
        await input.fill(label === 'سعر الصرف' ? '5.225' : label === 'القيمة ج.م' ? '1000000' : '999999');
        assert.equal(
          await input.evaluate((el: HTMLInputElement) => {
            const s = getComputedStyle(el),
              ctx = document.createElement('canvas').getContext('2d')!;
            ctx.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
            return (
              ctx.measureText(el.value).width <=
              el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) + 1
            );
          }),
          true,
          `${label}: complete input value visible`,
        );
        await input.fill('');
      }
      const equal = await page
        .locator('.purchase-row')
        .last()
        .locator('span')
        .nth(1)
        .evaluate((el) => {
          const a = el.querySelector('.purchase-type-badge')!.getBoundingClientRect(),
            b = el.querySelector('.operation-actor')!.getBoundingClientRect();
          return Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;
        });
      assert.ok(equal, 'type and employee badges have equal dimensions');
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2),
        false,
        'no outer page overflow',
      );
      await page.screenshot({ path: `artifacts/purchase-compact-million/${theme}-${viewport.width}.png` });
    }
  assert.equal(financialState(), before, 'layout tests never mutate recorded amounts');
  await page.setViewportSize({ width: 1600, height: 1000 });
  const appearance = page.locator('.shell-appearance-toggle');
  for (const shell of ['original', '03', 'cockpit']) {
    for (let i = 0; (await appearance.getAttribute('data-appearance')) !== shell && i < 3; i++)
      await appearance.click();
    await expect(appearance).toHaveAttribute('data-appearance', shell);
    const columns = await page
      .locator('.purchase-register')
      .evaluate((el) => getComputedStyle(el).getPropertyValue('--purchase-columns').trim());
    assert.equal(Boolean(columns), shell === 'cockpit', 'compact columns apply only to the new appearance');
    await expect(page.locator('.purchase-row')).toHaveCount(3);
  }
  const editor = page.locator('.purchase-inline-editor');
  await editor.getByRole('textbox', { name: 'نوع آخر', exact: true }).fill('اختبار حفظ مليون — تجريبي');
  await editor.getByRole('textbox', { name: 'القيمة ج.م', exact: true }).fill('1000000');
  await editor.getByRole('textbox', { name: 'سعر الصرف', exact: true }).fill('5.225');
  await editor.getByRole('textbox', { name: 'المسدد', exact: true }).fill('999999');
  await editor.getByRole('textbox', { name: 'مستهلك فودافون', exact: true }).fill('999999');
  await editor.getByRole('button', { name: 'اعتماد الصف', exact: true }).click();
  await expect(page.locator('.purchase-row')).toHaveCount(4);
  const saved = listPurchases(db, admin, 'al_bayan', null, null).entries.find(
    (entry) => entry.itemLabel === 'اختبار حفظ مليون — تجريبي',
  )!;
  assert.ok(saved);
  assert.equal(saved.egpValueUnits, 1_000_000);
  assert.equal(saved.exchangeRate, 5.225);
  assert.equal(saved.resultUnits, 191388);
  assert.equal(saved.paidUnits, 999999);
  assert.equal(saved.vodafoneConsumedUnits, 999999);
  assert.equal(
    JSON.stringify(db.prepare('SELECT * FROM purchase_entries WHERE id<>? ORDER BY id').all(saved.id)),
    before,
    'existing transactions remain untouched after the explicit test save',
  );
  await page.reload();
  await expect(page.locator('.purchase-row')).toHaveCount(4);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: million EGP, six-digit amounts, negative balances, 5.225 rate, long names, 12 viewports, appearance isolation, real UI save/reload and unchanged historical entries. Synthetic DB only.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
