import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { customerRegisterFixture } from './helpers/customerRegisterFixture.ts';

const { db, admin } = customerRegisterFixture(6);
const server = createApp(db, loadConfig({ databasePath: ':memory:', publicOrigin: '', internetRequired: false, secureCookie: false }));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  await listen(server, '127.0.0.1', 0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext();
  await context.addCookies([{ name: 'abdo_session', value: createSession(db, admin.id, '1', 12).token, url: base }]);
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let meReads = 0;
  page.on('response', response => { if (new URL(response.url()).pathname === '/api/me') meReads++; });
  const session = await context.newCDPSession(page);
  await session.send('Network.enable');
  const assets = new Set<string>();
  let transferred = 0;
  session.on('Network.responseReceived', event => {
    if (new URL(event.response.url).pathname.startsWith('/assets/')) assets.add(event.requestId);
  });
  session.on('Network.loadingFinished', event => { if (assets.has(event.requestId)) transferred += event.encodedDataLength; });
  await page.goto(base + '/erp');
  await expect(page.locator('.debt-total-card')).toBeVisible({ timeout: 20000 });
  await page.evaluate(() => document.fonts.ready);
  const first = transferred, firstMe = meReads;
  assets.clear(); transferred = 0;
  await page.reload();
  await expect(page.locator('.debt-total-card')).toBeVisible({ timeout: 20000 });
  await page.evaluate(() => document.fonts.ready);
  assert.ok(first > 0, 'Cold navigation fetches application assets');
  assert.ok(transferred < first / 2, 'Repeat navigation reuses browser asset cache');
  assert.ok(meReads > firstMe, 'Reload still validates the authenticated user and permissions on the server');
  assert.deepEqual(errors, []);
  console.log(`PASS real browser: assets ${first} -> ${transferred} transferred bytes after reload; authenticated session revalidated, zero browser errors. Synthetic data only.`);
} finally {
  await browser.close(); server.closeRealtimeConnections(); server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve())); db.close();
}
