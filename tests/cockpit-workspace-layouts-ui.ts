import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { cockpitPreviewFixture } from './helpers/cockpitPreviewFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { createCustomer } from '../src/server/domain/customers.ts';
import {
  assignCustomers,
  submitCollection,
  decideCollection,
  markCollectionCashReceived,
} from '../src/server/domain/collections.ts';

console.log('Preparing isolated fixture.');
const { db, admin, collector } = cockpitPreviewFixture();
console.log('Base fixture prepared.');
for (let stage = 0; stage < 4; stage++) {
  const result = createCustomer(
    db,
    admin,
    { requestId: `layout-customer-${stage}`, name: `كارت مرحلة ${stage}`, openingBalance: 2500 },
    'ui-test',
  );
  const id = String((result.body.customer as { id: string }).id);
  const assignment = assignCustomers(
    db,
    admin,
    { customerIds: [id], assigneeUserId: collector.id },
    'ui-test',
  ).assignmentIds[0];
  if (!stage) continue;
  const receipt = submitCollection(
    db,
    collector,
    assignment,
    {
      requestId: `layout-submission-${stage}`,
      mode: stage === 3 ? 'full' : 'partial',
      amountUnits: stage === 3 ? 2500 : 500,
    },
    'ui-test',
  );
  if (stage > 1) decideCollection(db, admin, receipt.id, { decision: 'approve' }, 'ui-test');
  if (stage === 3) markCollectionCashReceived(db, admin, receipt.id, 'ui-test');
}
const financialState = () =>
  JSON.stringify(
    [
      'customers',
      'debt_transactions',
      'purchase_entries',
      'treasury_cash_entries',
      'masraweya_entries',
      'collection_submissions',
    ].map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()),
  );
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', publicOrigin: '', secureCookie: false, internetRequired: false }),
);
console.log('Starting browser acceptance.');
const browser = await chromium.launch();
mkdirSync('artifacts/cockpit-workspace-layouts', { recursive: true });
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1080 },
    reducedMotion: 'reduce',
  });
  await context.addCookies([
    { name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base },
  ]);
  await context.addInitScript(() => {
    localStorage.setItem('abdo-shell-appearance', 'cockpit');
  });
  const page = await context.newPage(),
    errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.goto(base + '/erp');
  await expect(page.locator('html')).toHaveAttribute('data-royal-shell', 'cockpit', { timeout: 45000 });
  console.log('Authenticated synthetic preview.');
  const before = financialState();
  const sections = [
    ['collections', 'قسم استلامات الديون', '.collection-stage-board'],
    ['purchases', 'قسم المشتريات', '.purchase-row'],
    ['masraweya', 'صفحة المصراوية', '.masraweya-work-table'],
    ['treasury', 'الخزينة', '.treasury-ledger [data-sequence]'],
    ['reports', 'التقارير الذكية', '.closing-visible-history'],
    ['settings', 'الإعدادات', '.settings-tools-grid'],
  ];
  for (const [name, title, ready] of sections) {
    await page.setViewportSize({ width: 1600, height: 1080 });
    await page.locator('.sidebar nav').getByRole('button', { name: title, exact: true }).click();
    await expect(page.locator(ready).first()).toBeVisible();
    for (const theme of ['light', 'dark'])
      for (const width of [1600, 1280, 1024, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 1080 });
        await page.evaluate((theme) => {
          document.documentElement.dataset.theme = theme;
        }, theme);
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all(
            document
              .getAnimations()
              .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
              .map((animation) => animation.finished.catch(() => {})),
          );
          await new Promise(requestAnimationFrame);
        });
        if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2))
          console.log(
            await page.evaluate(() =>
              [...document.querySelectorAll('body *')]
                .filter((el) => {
                  const r = el.getBoundingClientRect();
                  return r.width && (r.right > innerWidth + 2 || r.left < -2);
                })
                .slice(0, 12)
                .map((el) => ({ class: el.className, width: el.getBoundingClientRect().width })),
            ),
          );
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2),
          false,
          `${name}/${theme}/${width}: page overflow`,
        );
        if (width > 900) {
          const sidebar = await page.locator('.sidebar').boundingBox();
          assert.ok(
            sidebar && Math.abs(sidebar.x + sidebar.width - width) < 2,
            'Shared sidebar stays at the right',
          );
          assert.ok(
            await page
              .locator('.sidebar nav button')
              .evaluateAll((nodes) => nodes.every((el) => parseFloat(getComputedStyle(el).fontSize) >= 9)),
            'Section names are visible',
          );
        }
        if (name === 'collections') {
          await expect(page.locator('.collection-stage .board-assignment')).toHaveCount(7);
          for (let stage = 0; stage < 4; stage++)
            await expect(
              page
                .locator(`.collection-stage[data-stage="${stage}"]`)
                .getByText(`كارت مرحلة ${stage}`, { exact: true }),
            ).toBeVisible();
        }
        if (name === 'reports') {
          await expect(page.getByTestId('closing-history-row')).toHaveCount(20);
          assert.ok(
            await page
              .locator('.closing-visible-history td:nth-child(2)')
              .evaluateAll((nodes) => nodes.every((el) => el.scrollWidth <= el.clientWidth + 1)),
            'All 20 snapshot amounts fit completely',
          );
        }
        if ([1600, 390].includes(width))
          await page.screenshot({
            path: `artifacts/cockpit-workspace-layouts/${name}-${theme}-${width}.png`,
          });
      }
    console.log(`PASS ${name}: six widths × two themes; sidebar and displayed cards.`);
  }
  assert.equal(
    financialState(),
    before,
    'Presentation and responsive navigation must not write financial data',
  );
  await page.setViewportSize({ width: 1600, height: 1080 });
  const navigate = async (name: string) => {
    await page.locator('.sidebar nav').getByRole('button', { name, exact: true }).click();
  };
  await navigate('قسم استلامات الديون');
  let card = page.locator('.board-assignment').filter({ hasText: 'كارت مرحلة 1' });
  await card.locator('summary').click();
  await card.getByRole('button', { name: 'رفض', exact: true }).click();
  await expect(
    page.locator('.collection-stage[data-stage="0"] .board-assignment').filter({ hasText: 'كارت مرحلة 1' }),
  ).toHaveCount(1);
  await expect(page.locator('.collection-stage .board-assignment')).toHaveCount(7);
  card = page.locator('.board-assignment').filter({ hasText: 'كارت مرحلة 2' });
  await card.locator('summary').click();
  await card.getByRole('button', { name: 'تأكيد استلام النقدية', exact: true }).click();
  await expect(
    page.locator('.collection-stage[data-stage="0"] .board-assignment').filter({ hasText: 'كارت مرحلة 2' }),
  ).toHaveCount(1);
  await expect(page.locator('.collection-stage .board-assignment')).toHaveCount(7);
  console.log(
    'PASS rejection preserves assignment; received partial returns to collection, with no duplicate cards.',
  );
  await navigate('قسم المشتريات');
  await page.locator('.purchase-row').first().getByRole('button', { name: 'تعديل', exact: true }).click();
  await expect(
    page.locator('.purchase-inline-editor').first().getByLabel('القيمة ج.م', { exact: true }),
  ).toHaveValue('15600');
  await page.getByRole('button', { name: 'إلغاء التعديل', exact: true }).click();
  await navigate('صفحة المصراوية');
  const commission = page.locator('.masraweya-work-table tbody tr').first().locator('input').nth(1);
  await expect(commission).toHaveValue('25');
  assert.ok((await commission.boundingBox())!.width > 100, 'Commission has usable input width');
  await navigate('الخزينة');
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page.locator('.treasury-entry-form').getByLabel('القيمة', { exact: true })).toBeVisible();
  await page.locator('.treasury-entry-form').getByRole('button', { name: 'إلغاء', exact: true }).click();
  await page.getByRole('button', { name: 'تعديل المعاملة 21', exact: true }).click();
  const correction = page.getByRole('form', { name: 'تصحيح معاملة الخزينة' });
  await expect(correction.getByLabel('القيمة الصحيحة', { exact: true })).toHaveValue('2000');
  for (const width of [1600, 390]) {
    await page.setViewportSize({ width, height: 1080 });
    await correction.getByRole('button', { name: /حفظ/ }).scrollIntoViewIfNeeded();
    await expect(correction.getByRole('button', { name: /حفظ/ })).toBeInViewport();
    await page.screenshot({ path: `artifacts/cockpit-workspace-layouts/treasury-editor-${width}.png` });
  }
  await correction.getByRole('button', { name: 'إلغاء التعديل', exact: true }).click();
  await page.setViewportSize({ width: 1600, height: 1080 });
  await navigate('التقارير الذكية');
  await page.getByTestId('closing-history-row').first().getByRole('button').click();
  await expect(page.locator('.closing-journal-modal')).toBeVisible();
  await page.locator('.closing-journal-modal').getByRole('button', { name: /إغلاق/ }).click();
  await navigate('الإعدادات');
  await page.locator('[data-module="accounts"]').click();
  await expect(page.locator('.settings-accounts-shell')).toBeVisible();
  await page.getByRole('button', { name: 'العودة إلى الإعدادات', exact: true }).click();
  await page.locator('[data-module="security"]').click();
  await expect(page.locator('.settings-operations-shell')).toBeVisible();
  assert.deepEqual(errors, []);
  console.log(
    'PASS original section actions open their real editors/details; zero browser errors. Synthetic in-memory database only.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
