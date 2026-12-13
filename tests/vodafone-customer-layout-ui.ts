import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { submitRequest, decideRequest } from '../src/server/vodafone/commands.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
const { db, admin, clients } = await vodafoneFixture();
const done = submitRequest(
  db,
  clients[0],
  { requestId: 'layout-done', kind: 'transfer', amountLyd: 200, phone: '01011111111', rateVersion: 1 },
  'test',
).item;
decideRequest(
  db,
  admin,
  done.id,
  {
    requestId: 'layout-complete',
    action: 'complete',
    expectedVersion: done.version,
    senderPhone: '1234',
    confirmExecution: true,
  },
  'test',
);
submitRequest(
  db,
  clients[0],
  { requestId: 'layout-pending', kind: 'transfer', amountLyd: 300, phone: '01111111111', rateVersion: 1 },
  'test',
);
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
);
await listen(server, '127.0.0.1', 0);
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
const browser = await chromium.launch(),
  shots = resolve('artifacts/vodafone-customer-compact');
mkdirSync(shots, { recursive: true });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addCookies([
    { name: 'abdo_vodafone_session', value: createSession(db, clients[0].id, '1', 12).token, url: base },
  ]);
  const page = await context.newPage(),
    errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + '/vodafone');
  await page.locator('[name=phone]').fill('01212345678');
  await page.locator('[name=amountEgp]').fill('1045000');
  await expect(page.locator('[name=amountLyd]')).toHaveValue('200000');
  assert.ok(
    await page.locator('.vf-client-rate .vf-rate-value').evaluate((el) => {
      const style = getComputedStyle(el);
      return parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle === 'solid';
    }),
    'Exchange rate has its own outlined frame',
  );
  for (const [width, height] of [
    [390, 844],
    [360, 780],
    [1366, 768],
  ]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark']) {
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      const bounds = await page.getByRole('button', { name: 'إرسال الحوالة', exact: true }).boundingBox();
      assert.ok(bounds && bounds.y + bounds.height <= height, 'Send is visible without scrolling');
      const form = page.locator('.vf-transfer-compact');
      const phone = form.locator('[name=phone]');
      const formBounds = (await form.boundingBox())!,
        phoneBounds = (await phone.boundingBox())!;
      const mobile = width <= 700;
      assert.ok(
        mobile ? phoneBounds.width >= formBounds.width * 0.95 : phoneBounds.width <= formBounds.width * 0.65,
        'Recipient uses the available width on mobile and stays compact on desktop',
      );
      assert.ok(
        Math.abs(phoneBounds.x + phoneBounds.width / 2 - formBounds.x - formBounds.width / 2) < 2,
        'Recipient centered',
      );
      assert.ok(
        await form
          .locator('input')
          .evaluateAll((inputs) => inputs.every((input) => getComputedStyle(input).textAlign === 'center')),
        'Recipient and both amounts are centered',
      );
      await expect(form.locator('.vf-conversion-note, #vf-phone-help, i')).toHaveCount(0);
      await expect(page.getByRole('textbox', { name: 'ملاحظة', exact: true })).toBeVisible();
      const rate = (await form.locator('.vf-rate-value').boundingBox())!;
      assert.ok(Math.abs(rate.x + rate.width / 2 - formBounds.x - formBounds.width / 2) < 2, 'Rate centered');
      const arrows = await form.locator('.vf-rate-display svg').all();
      assert.equal(arrows.length, 2);
      assert.ok((await arrows[0].boundingBox())!.x > rate.x + rate.width, 'Up arrow on right');
      assert.ok((await arrows[1].boundingBox())!.x < rate.x, 'Down arrow on left');
      assert.ok(
        await form
          .locator('input')
          .evaluateAll((inputs) => inputs.every((el) => el.scrollWidth <= el.clientWidth)),
        'All digits fit',
      );
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'No page horizontal overflow',
      );
      await page.screenshot({ path: resolve(shots, `form-${width}-${theme}.png`), animations: 'disabled' });
      const layout = await page.evaluate(() => ({
        height: document.documentElement.scrollHeight,
        blocks: [...document.querySelectorAll('main > *, .vf-customer-body > *')].map((el) => ({
          class: el.className,
          height: el.getBoundingClientRect().height,
        })),
      }));
      assert.ok(
        layout.height <= height + 2,
        `Default workspace fits ${width}x${height}: ${JSON.stringify(layout)}`,
      );
    }
  }
  // Only a final result actually seen in the foreground expires from the quick preview.
  await page.setViewportSize({ width: 1366, height: 900 });
  await expect(page.locator('.vf-latest-list .vf-panel')).toHaveCount(2);
  await expect(page.locator('.vf-latest-list .vf-panel')).toHaveCount(1, { timeout: 25_000 });
  await expect(page.locator('.vf-latest-list')).toContainText('01111111111');
  await page.getByRole('button', { name: 'السجل', exact: true }).click();
  const register = page.locator('.vf-register');
  await expect(register.locator('tr.vf-request')).toHaveCount(2);
  await expect(register.getByRole('button', { name: /نسخ/ })).toHaveCount(0);
  await expect(register.getByRole('columnheader', { name: 'نسخ', exact: true })).toHaveCount(0);
  const row = register.locator('tr.vf-request').filter({ hasText: '01011111111' });
  await row.getByRole('button', { name: 'متابعة', exact: true }).click();
  await expect(row.locator('xpath=following-sibling::tr[1]')).toHaveClass('vf-tracking-row');
  await expect(register.locator('.vf-tracking-row')).toContainText('تمت العملية');
  await row.getByRole('button', { name: 'متابعة', exact: true }).click();
  await expect(register.locator('.vf-tracking-row')).toHaveCount(0);
  const reference = row.locator('code');
  assert.ok(await reference.evaluate((el) => el.scrollWidth <= el.parentElement!.clientWidth));
  await page.screenshot({ path: resolve(shots, 'history.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'حوالة جديدة', exact: true }).click();
  await expect(page.locator('.vf-latest-list .vf-panel')).toHaveCount(1);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: compact form 3 viewports light/dark; exact conversion; seen final preview expires while pending remains; history retains both; no customer copy controls; row follow-up toggles; reference fits; no browser errors.',
  );
} finally {
  await browser.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
}
