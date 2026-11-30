import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { openDatabase } from '../src/server/db/database.ts';
import { fixtureAdmin } from './helpers/financialFixture.ts';
import { listPurchases } from '../src/server/domain/purchaseQueries.ts';
import { createPurchaseEntry } from '../src/server/domain/purchaseEntryCommands.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';

const db = openDatabase(':memory:'),
  admin = fixtureAdmin(db);
for (let index = 0; index < 102; index++) {
  const page = listPurchases(db, admin, 'al_bayan', null, null);
  createPurchaseEntry(
    db,
    admin,
    'al_bayan',
    {
      requestId: 'purchase-read-scope-' + index,
      expectedDayVersion: page.day.version,
      itemCode: 'custom',
      itemLabel: 'بيان تجريبي ' + index,
      egpValueUnits: 10,
      exchangeRate: '1',
      calculationMode: 'divide',
      paidUnits: 0,
      vodafoneConsumedUnits: 0,
    },
    'test',
  );
}
listPurchases(db, admin, 'simsim', null, null);
const before = JSON.stringify(db.prepare('SELECT * FROM purchase_entries ORDER BY id').all());
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', publicOrigin: '', secureCookie: false, internetRequired: false }),
);
const browser = await chromium.launch();
try {
  await listen(server, '127.0.0.1', 0);
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port;
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    reducedMotion: 'reduce',
  });
  await context.addCookies([
    { name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base },
  ]);
  const page = await context.newPage(),
    errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(base + '/erp');
  await page.locator('.sidebar nav').getByRole('button', { name: 'قسم المشتريات', exact: true }).click();
  for (const failure of [false, true]) {
    await expect(page.locator('.purchase-row')).toHaveCount(100);
    let release!: () => void, requested!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const caught = new Promise<void>((resolve) => {
      requested = resolve;
    });
    await page.route('**/api/purchases/al_bayan?*', async (route) => {
      if (!new URL(route.request().url()).searchParams.has('before')) return route.continue();
      const response = await route.fetch();
      requested();
      await held;
      if (failure)
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, error: { code: 'OLD_READ', message: 'خطأ من البيان القديم' } }),
        });
      else await route.fulfill({ response });
    });
    await page.getByRole('button', { name: 'تحميل معاملات أقدم', exact: true }).click();
    await caught;
    await page.getByRole('button', { name: 'سمسم', exact: true }).click();
    await expect(page.locator('.purchase-row')).toHaveCount(0);
    const delivered = page.waitForResponse(
      (response) =>
        response.url().includes('/al_bayan?') && new URL(response.url()).searchParams.has('before'),
    );
    release();
    await (await delivered).finished();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await expect(page.locator('.purchase-row')).toHaveCount(0);
    await expect(page.locator('.purchase-message')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'ترحيل اليوم', exact: true })).toBeEnabled();
    await page.unroute('**/api/purchases/al_bayan?*');
    await page.getByRole('button', { name: 'البيان', exact: true }).click();
  }
  await expect(page.locator('.purchase-row')).toHaveCount(100);
  await page.getByRole('button', { name: 'تحميل معاملات أقدم', exact: true }).click();
  await expect(page.locator('.purchase-row')).toHaveCount(102);
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM purchase_entries ORDER BY id').all()), before);
  assert.deepEqual(errors, []);
  console.log(
    'PASS purchase read isolation: delayed old success/error ignored after merchant switch; normal older pages work; financial data unchanged.',
  );
} finally {
  await browser.close();
  server.closeRealtimeConnections();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
