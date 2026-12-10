import {
  prepareTransferCompletion,
  cancelTransferFromRow,
  downloadGeneratedReceipt,
} from './helpers/vodafoneUiActions.ts';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { submitRequest } from '../src/server/vodafone/commands.ts';
import { profile } from '../src/server/vodafone/reads.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
const { db, admin, clients } = await vodafoneFixture();
const success = submitRequest(
  db,
  clients[0],
  {
    requestId: 'register-ui-success',
    kind: 'transfer',
    amountLyd: 150,
    phone: '01012345678',
    rateVersion: 1,
  },
  'test',
).item;
const failed = submitRequest(
  db,
  clients[0],
  { requestId: 'register-ui-failure', kind: 'transfer', amountLyd: 45, phone: '01112345678', rateVersion: 1 },
  'test',
).item;
submitRequest(db, clients[0], { requestId: 'register-ui-deposit', kind: 'payment', amountLyd: 30 }, 'test');
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
);
await listen(server, '127.0.0.1', 0);
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
  browser = await chromium.launch(),
  dir = resolve('artifacts/vodafone-register');
mkdirSync(dir, { recursive: true });
try {
  const context = await browser.newContext({
    viewport: { width: 1540, height: 1000 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  await context.addCookies([
    { name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base },
  ]);
  const page = await context.newPage(),
    errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + '/erp');
  await page.getByRole('button', { name: 'استلامات تحويلات فودافون كاش', exact: true }).click();
  const table = page.locator('.vf-register'),
    row = (id: string) =>
      table.locator('tr.vf-request').filter({ has: page.getByText(id.slice(0, 8), { exact: true }) });
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table.getByRole('columnheader', { name: 'رقم المستلم', exact: true })).toBeVisible();
  await row(success.id).getByRole('button', { name: 'نسخ للمنفّذ', exact: true }).click();
  assert.equal(
    (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'),
    '01012345678\n783',
  );
  await row(success.id).getByRole('button', { name: 'نسخ الرقم', exact: true }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '01012345678');
  await row(success.id).getByRole('button', { name: 'نسخ القيمة', exact: true }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '783');
  await expect(page.getByRole('button', { name: 'تجهيز توجيه API', exact: true })).toHaveCount(0);
  assert.equal(profile(db, clients[0]).balanceUnits, -100);
  const editor = await prepareTransferCompletion(page, row(success.id), '01099998888');
  await editor.getByRole('button', { name: 'تأكيد نجاح الحوالة', exact: true }).click();
  await expect(editor).toHaveCount(0);
  assert.equal(profile(db, clients[0]).balanceUnits, 50);
  await downloadGeneratedReceipt(page, row(success.id), resolve(dir, 'successful-result.png'));
  await cancelTransferFromRow(page, row(failed.id), 'الرقم غير صحيح');
  assert.equal(profile(db, clients[0]).balanceUnits, 50);
  await downloadGeneratedReceipt(page, row(failed.id), resolve(dir, 'failed-result.png'));
  for (const file of ['successful-result.png', 'failed-result.png']) {
    const bytes = readFileSync(resolve(dir, file));
    assert.equal(bytes.readUInt32BE(16), 900);
    assert.equal(bytes.readUInt32BE(20), 1500);
    assert.ok(bytes.length > 1000);
  }
  const large = submitRequest(
    db,
    clients[1],
    {
      requestId: 'register-ui-million',
      kind: 'transfer',
      amountLyd: 1000000,
      phone: '01212345678',
      rateVersion: 1,
    },
    'test',
  ).item;
  await page.reload();
  await expect(table.locator('tbody tr')).toHaveCount(3);
  await expect(row(large.id).getByRole('button', { name: 'نسخ القيمة', exact: true })).toHaveText(
    '5,225,000',
  );
  await expect(table.locator('thead th').first()).toHaveText('نسخ');
  await expect(table.locator('thead th').last()).toHaveText('الإجراءات');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    for (const field of [
      row(success.id).locator('td[dir=ltr]'),
      row(success.id).locator('code'),
      row(large.id).getByRole('button', { name: 'نسخ القيمة', exact: true }),
    ])
      assert.equal(
        await field.evaluate((el) => {
          const r = document.createRange();
          r.selectNodeContents(el);
          return r.getClientRects().length;
        }),
        1,
        'Numbers remain on one complete line',
      );
    const badges = await table.locator('.vf-state').evaluateAll((elements) =>
      elements.map((el) => {
        const r = el.getBoundingClientRect(),
          cell = el.closest('td')!.getBoundingClientRect();
        return {
          width: r.width,
          height: r.height,
          inside: r.left >= cell.left && r.right <= cell.right,
          center: Math.abs(r.left + r.right - (cell.left + cell.right)) < 3,
        };
      }),
    );
    assert.equal(new Set(badges.map((b) => b.width)).size, 1);
    assert.equal(new Set(badges.map((b) => b.height)).size, 1);
    assert.ok(badges.every((b) => b.inside && b.center));
    assert.ok(
      await table
        .locator('tbody tr')
        .evaluateAll((rows) =>
          rows.every((row) => row.lastElementChild?.classList.contains('vf-actions-cell')),
        ),
    );
    assert.ok(
      await table
        .locator('tbody tr')
        .evaluateAll((rows) =>
          rows.every((row) => row.firstElementChild?.classList.contains('vf-copy-cell')),
        ),
    );
    assert.ok(
      await table
        .locator('.vf-client-cell')
        .evaluateAll((cells) => cells.every((cell) => cell.getBoundingClientRect().width <= 126)),
    );
    await page.screenshot({ path: resolve(dir, 'admin-' + theme + '.png'), animations: 'disabled' });
  }
  let lostStart = true;
  await page.route('**/api/vodafone/admin/requests/' + large.id, async (route) => {
    const response = await route.fetch();
    if (lostStart) {
      lostStart = false;
      await route.abort('failed');
    } else await route.fulfill({ response });
  });
  await row(large.id)
    .getByRole('button', { name: 'بدء التنفيذ', exact: true })
    .evaluate((el: HTMLButtonElement) => {
      for (let i = 0; i < 20; i++) el.click();
    });
  await expect(
    row(large.id).getByRole('button', { name: 'التحقق من بدء التنفيذ', exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => db.prepare('SELECT version FROM vf_requests WHERE id=?').get(large.id)!.version)
    .toBe(2);
  await row(large.id).getByRole('button', { name: 'التحقق من بدء التنفيذ', exact: true }).click();
  await expect(row(large.id).getByRole('button', { name: 'التحقق من بدء التنفيذ', exact: true })).toHaveCount(
    0,
  );
  await expect(row(large.id)).toContainText('جارٍ التنفيذ');
  assert.equal(db.prepare('SELECT version FROM vf_requests WHERE id=?').get(large.id)!.version, 2);
  await page.getByRole('button', { name: 'طلبات الإيداع السابقة', exact: true }).click();
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.getByRole('columnheader', { name: 'رقم المستلم', exact: true })).toHaveCount(0);
  await expect(table).toContainText('30');
  await page.getByRole('button', { name: 'حوالات فودافون', exact: true }).click();
  await expect(table.locator('tbody tr')).toHaveCount(3);
  for (const width of [360, 390, 768, 1540]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await table.evaluate((el) => el.scrollWidth > el.clientWidth + 2), false);
    await expect(table.locator('table')).toBeVisible();
  }
  assert.deepEqual(errors, []);
  console.log(
    'VF register UI passed: separate pages, three clipboard formats, hidden API controls, completion/cancellation, two real PNG downloads and four viewport sizes.',
  );
} finally {
  await browser.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
