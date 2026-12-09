import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { submitRequest } from '../src/server/vodafone/commands.ts';
import { prepareDispatch } from '../src/server/vodafone/executors.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
const { db, admin, clients } = await vodafoneFixture();
const first = submitRequest(
  db,
  clients[0],
  {
    requestId: 'cooldown-ui-original',
    kind: 'transfer',
    phone: '01012345678',
    amountLyd: 100,
    rateVersion: 1,
  },
  'test',
).item;
prepareDispatch(
  db,
  admin,
  first.id,
  { requestId: 'cooldown-ui-prepare', providerKey: 'test-executor', expectedVersion: 1 },
  'test',
);
const root = mkdtempSync(join(tmpdir(), 'vf-cooldown-ui-'));
const server = createApp(
  db,
  loadConfig({
    databasePath: ':memory:',
    personalVaultDirectory: root,
    internetRequired: false,
    publicOrigin: '',
    secureCookie: false,
  }),
);
await listen(server, '127.0.0.1', 0);
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
  browser = await chromium.launch(),
  errors: string[] = [];
const shots = resolve('artifacts/vodafone-cooldown');
mkdirSync(shots, { recursive: true });
try {
  const client = await browser.newContext({ viewport: { width: 1100, height: 1000 } }),
    manager = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  for (const [context, user] of [
    [client, clients[0]],
    [manager, admin],
  ] as const)
    await context.addCookies([
      { name: user.accountType === 'vodafone_customer' ? 'abdo_vodafone_session' : 'abdo_session', value: createSession(db, user.id, '1', 12).token, url: base },
    ]);
  const p = await client.newPage(),
    a = await manager.newPage();
  for (const page of [p, a]) page.on('pageerror', (e) => errors.push(e.message));
  await p.clock.install();
  await p.goto(base + '/vodafone');
  await expect(p.locator('.vf-customer-balance')).toBeVisible();
  await p.locator('[name=amountLyd]').fill('100');
  for (const phone of ['01312345678', '09123456789', '010123456789', '01012']) {
    await p.locator('[name=phone]').fill(phone);
    await expect(p.locator('[name=phone]')).toHaveValue(phone);
    await expect(p.getByRole('button', { name: 'إرسال الحوالة', exact: true })).toBeDisabled();
  }
  for (const phone of ['01011111111', '01111111111', '01211111111', '01511111111']) {
    await p.locator('[name=phone]').fill(phone);
    await expect(p.getByRole('button', { name: 'إرسال الحوالة', exact: true })).toBeEnabled();
  }
  await p.locator('[name=phone]').fill('٠١٠١٢٣٤٥٦٧٨');
  await expect(p.locator('[name=phone]')).toHaveValue('01012345678');
  await p.getByRole('button', { name: 'إرسال الحوالة', exact: true }).click();
  await expect(p.locator('.vf-cooldown')).toContainText('20 دقيقة');
  await expect(p.getByRole('button', { name: 'انتظار انتهاء المدة', exact: true })).toBeDisabled();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_requests').get()!.n, 1);
  await p.locator('[name=amountLyd]').fill('101');
  await expect(p.locator('.vf-cooldown')).toContainText('10 دقائق');
  await expect(p.getByRole('button', { name: 'انتظار انتهاء المدة', exact: true })).toBeDisabled();
  await p.locator('[name=phone]').fill('01112345678');
  await expect(p.locator('.vf-cooldown')).toHaveCount(0);
  await expect(p.getByRole('button', { name: 'إرسال الحوالة', exact: true })).toBeEnabled();
  await p.locator('[name=amountLyd]').fill('100');
  await p.locator('[name=phone]').fill('01012345678');
  await expect(p.locator('.vf-cooldown')).toContainText('20 دقيقة');
  // Only the browser clock advances: the server must still reject early resubmission.
  await p.clock.fastForward(21 * 60000);
  await expect(p.getByRole('button', { name: 'إرسال الحوالة مجددًا', exact: true })).toBeEnabled();
  assert.equal(
    db.prepare('SELECT COUNT(*) n FROM vf_requests').get()!.n,
    1,
    'No automatic transfer after the countdown',
  );
  await p.getByRole('button', { name: 'إرسال الحوالة مجددًا', exact: true }).click();
  await expect(p.getByRole('button', { name: 'انتظار انتهاء المدة', exact: true })).toBeDisabled();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_requests').get()!.n, 1);
  for (const theme of ['light', 'dark']) {
    await p.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await p.screenshot({ path: resolve(shots, 'customer-' + theme + '.png'), animations: 'disabled' });
  }
  db.prepare('UPDATE vf_transfer_attempts SET created_at=? WHERE request_id=?').run(
    new Date(Date.now() - 21 * 60000).toISOString(),
    first.id,
  );
  await p.clock.fastForward(21 * 60000);
  await p.getByRole('button', { name: 'إرسال الحوالة مجددًا', exact: true }).click();
  await expect(p.locator('[name=phone]')).toHaveValue('');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM vf_requests').get()!.n, 2);
  await a.goto(base + '/erp');
  await a.getByRole('button', { name: 'استلامات تحويلات فودافون كاش', exact: true }).click();
  await expect(a.locator('.vf-admin')).toBeVisible();
  await expect(a.getByRole('button', { name: 'تجهيز توجيه API', exact: true })).toHaveCount(0);
  assert.ok(!(await a.locator('.vf-admin').innerText()).includes('API'));
  assert.deepEqual(errors, []);
  console.log(
    'VF cooldown UI passed: four prefixes, no pasted-number truncation, Arabic digits, separate 10/20 waits, recipient changes, no automatic send, server clock enforcement and hidden API controls.',
  );
} finally {
  await browser.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
  assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep));
  rmSync(root, { recursive: true, force: true });
}
