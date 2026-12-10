import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, expect } from '@playwright/test';
import { vodafoneFixture } from './helpers/vodafoneFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { profile } from '../src/server/vodafone/reads.ts';
import { resultReceipt } from '../src/server/vodafone/receipts.ts';
const { db, admin, clients } = await vodafoneFixture();
const server = createApp(
  db,
  loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
);
await listen(server, '127.0.0.1', 0);
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
  browser = await chromium.launch(),
  shots = resolve('artifacts/vodafone-inline');
mkdirSync(shots, { recursive: true });
try {
  const cc = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    }),
    ac = await browser.newContext({ viewport: { width: 1450, height: 1000 } });
  for (const [ctx, user] of [
    [cc, clients[0]],
    [ac, admin],
  ] as const) {
    await ctx.addCookies([
      { name: user.accountType === 'vodafone_customer' ? 'abdo_vodafone_session' : 'abdo_session', value: createSession(db, user.id, '1', 12).token, url: base },
    ]);
    await ctx.addInitScript(() => {
      const draws: { text: string; y: number }[] = [];
      Object.defineProperty(window, 'receiptDraws', { value: draws });
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
        if (this.canvas.width === 900) draws.push({ text, y });
        if (maxWidth === undefined) fillText.call(this, text, x, y);
        else fillText.call(this, text, x, y, maxWidth);
      };
      const state = window as unknown as {
        shared: { name: string; type: string; size: number }[];
        shareMode: string;
      };
      state.shared = [];
      state.shareMode = 'ok';
      Object.defineProperty(navigator, 'canShare', {
        configurable: true,
        value: () => state.shareMode !== 'unsupported',
      });
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async (data: ShareData) => {
          if (state.shareMode === 'abort') throw new DOMException('cancelled', 'AbortError');
          for (const file of data.files ?? [])
            state.shared.push({ name: file.name, size: file.size, type: file.type });
        },
      });
    });
  }
  const c = await cc.newPage(),
    a = await ac.newPage(),
    errors: string[] = [];
  for (const p of [a, c]) p.on('pageerror', (e) => errors.push(e.message));
  await c.goto(base + '/vodafone');
  await a.goto(base + '/erp');
  await a.getByRole('button', { name: 'استلامات تحويلات فودافون كاش', exact: true }).click();
  await c.locator('[name=phone]').fill('01011111111');
  await c.locator('[name=amountEgp]').fill('1045');
  await c.getByRole('button', { name: 'إرسال الحوالة', exact: true }).click();
  const row = a.locator('.vf-request');
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('button', { name: 'مراجعة الطلب', exact: true })).toHaveCount(0);
  await row.getByRole('button', { name: 'بدء التنفيذ', exact: true }).click();
  await expect(row).toContainText('جارٍ التنفيذ');
  await expect(row.getByRole('button', { name: 'رقم المرسل', exact: true })).toHaveCount(0);
  await row.getByRole('button', { name: 'إتمام العملية', exact: true }).click();
  const editor = a.getByRole('region', { name: 'إتمام الحوالة', exact: true });
  await expect(a.getByRole('dialog', { name: 'إتمام الحوالة', exact: true })).toBeVisible();
  await editor.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(row).toContainText('جارٍ التنفيذ');
  await row.getByRole('button', { name: 'إتمام العملية', exact: true }).click();
  await expect(a.locator('input[type=file]')).toHaveCount(0);
  await editor.locator('[name=senderPhone]').fill('123');
  await editor.locator('input[type=checkbox]').check();
  await expect(editor.getByRole('button', { name: 'تأكيد نجاح الحوالة', exact: true })).toBeDisabled();
  await editor.locator('[name=senderPhone]').fill('١٢٣٤');
  await editor.locator('input[type=checkbox]').uncheck();
  await expect(editor.getByRole('button', { name: 'تأكيد نجاح الحوالة', exact: true })).toBeDisabled();
  await editor.locator('input[type=checkbox]').check();
  for (const theme of ['light', 'dark']) {
    await a.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await a.screenshot({ path: resolve(shots, 'admin-confirm-' + theme + '.png'), animations: 'disabled' });
  }
  await editor.getByRole('button', { name: 'تأكيد نجاح الحوالة', exact: true }).evaluate((el) => {
    for (let i = 0; i < 20; i++) (el as HTMLButtonElement).click();
  });
  await expect(editor).toHaveCount(0);
  await expect(c.locator('.vf-customer-balance')).toContainText('100');
  assert.equal(profile(db, clients[0]).balanceUnits, 100);
  assert.equal(db.prepare('SELECT count(*) n FROM vf_proofs').get()!.n, 0);
  assert.equal(
    db.prepare('SELECT count(*) n FROM vf_actions WHERE result_json LIKE ?').get('%completed%')!.n,
    1,
  );
  await c.getByRole('button', { name: 'السجل', exact: true }).click();
  await c.getByRole('button', { name: 'الوصل / مشاركة', exact: true }).click();
  const viewer = c.getByRole('dialog', { name: 'وصل العملية', exact: true });
  await expect(viewer.getByRole('img')).toBeVisible();
  await expect
    .poll(() => viewer.getByRole('img').evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBe(900);
  const receiptDraws = await c.evaluate(
    () => (window as unknown as { receiptDraws: { text: string; y: number }[] }).receiptDraws,
  );
  assert.ok(receiptDraws.some((d) => d.text === 'تم التحويل بنجاح'));
  assert.ok(!receiptDraws.some((d) => d.text.includes('VIP') || d.text === 'التاريخ والوقت'));
  assert.ok(
    receiptDraws.find((d) => d.text === 'التاريخ')!.y < receiptDraws.find((d) => d.text === 'الوقت')!.y,
  );
  assert.ok(
    await viewer.getByRole('img').evaluate((el) => {
      const img = el as HTMLImageElement,
        canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return [
        [0, 0],
        [img.naturalWidth - 1, 0],
        [0, img.naturalHeight - 1],
        [img.naturalWidth - 1, img.naturalHeight - 1],
      ].every(([x, y]) => {
        const p = ctx.getImageData(x, y, 1, 1).data;
        return p[0] === 255 && p[1] === 255 && p[2] === 255 && p[3] === 255;
      });
    }),
    'Receipt has a plain white background to all four edges',
  );
  for (const theme of ['light', 'dark']) {
    await c.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await c.screenshot({
      path: resolve(shots, 'customer-receipt-' + theme + '.png'),
      animations: 'disabled',
    });
  }
  await viewer.getByRole('button', { name: 'مشاركة', exact: true }).click();
  assert.equal((await c.evaluate(() => (window as unknown as { shared: unknown[] }).shared)).length, 1);
  let downloads = 0;
  c.on('download', () => downloads++);
  await c.evaluate(() => ((window as unknown as { shareMode: string }).shareMode = 'abort'));
  await viewer.getByRole('button', { name: 'مشاركة', exact: true }).click();
  await expect(viewer.getByRole('status')).toContainText('أُلغيت');
  assert.equal(downloads, 0);
  await c.evaluate(() => ((window as unknown as { shareMode: string }).shareMode = 'unsupported'));
  const download = c.waitForEvent('download');
  await viewer.getByRole('button', { name: 'مشاركة', exact: true }).click();
  await (await download).saveAs(resolve(shots, 'shared-success.png'));
  assert.equal(readFileSync(resolve(shots, 'shared-success.png')).readUInt32BE(20), 1500);
  await viewer.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await c.getByRole('button', { name: 'حوالة جديدة', exact: true }).click();
  await c.locator('[name=phone]').fill('01111111111');
  await c.locator('[name=amountEgp]').fill('1045');
  await c.getByRole('button', { name: 'إرسال الحوالة', exact: true }).click();
  const cancelledRow = a.locator('.vf-request').filter({ hasText: '01111111111' });
  await expect(cancelledRow).toBeVisible();
  await cancelledRow.getByRole('button', { name: 'بدء التنفيذ', exact: true }).click();
  await expect(cancelledRow).toContainText('جارٍ التنفيذ');
  await cancelledRow.getByRole('button', { name: 'إلغاء', exact: true }).click();
  const cancel = a.getByRole('region', { name: 'إلغاء الحوالة', exact: true });
  await cancel.getByRole('combobox').selectOption({ label: 'سبب آخر' });
  const reason = 'توقفت المحفظة مؤقتًا، برجاء التأكد من صاحب الرقم قبل إعادة الطلب. '.repeat(3);
  await cancel.getByRole('textbox', { name: 'توضيح السبب', exact: true }).fill(reason);
  // The compact confirmation stays inside a phone viewport, independent of the wide register.
  await a.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await cancel.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.width <= 420 && r.right <= innerWidth && r.left >= 0 && r.top >= 0 && r.bottom <= innerHeight;
    }),
  );
  await cancel.getByRole('button', { name: 'تأكيد الإلغاء', exact: true }).click();
  await expect(cancel).toHaveCount(0);
  await expect(cancelledRow).toContainText('ملغاة');
  assert.equal(profile(db, clients[0]).balanceUnits, 100);
  await c.getByRole('button', { name: 'السجل', exact: true }).click();
  const customerCancelled = c.locator('.vf-mobile-history-card:visible').filter({ hasText: '01111111111' });
  await customerCancelled.getByRole('button', { name: 'الوصل / مشاركة', exact: true }).click();
  await expect(viewer.getByRole('img')).toBeVisible();
  await expect
    .poll(() => viewer.getByRole('img').evaluate((el) => (el as HTMLImageElement).naturalHeight))
    .toBeGreaterThan(400);
  const id = String(db.prepare("SELECT id FROM vf_requests WHERE phone='01111111111'").get()!.id);
  assert.equal(resultReceipt(db, clients[0], id).senderPhone, null);
  assert.equal(resultReceipt(db, clients[0], id).reason, 'سبب آخر: ' + reason.trim());
  const failDownload = c.waitForEvent('download');
  await viewer.getByRole('button', { name: 'حفظ الصورة', exact: true }).click();
  await (await failDownload).saveAs(resolve(shots, 'cancelled-result.png'));
  await viewer.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await a.setViewportSize({ width: 1450, height: 1000 });
  await cancelledRow.getByRole('button', { name: 'الوصل / مشاركة', exact: true }).click();
  const adminViewer = a.getByRole('dialog', { name: 'وصل العملية', exact: true });
  await expect(adminViewer.getByRole('img')).toBeVisible();
  await adminViewer.getByRole('button', { name: 'مشاركة', exact: true }).click();
  assert.equal((await a.evaluate(() => (window as unknown as { shared: unknown[] }).shared)).length, 1);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: small direct row actions, sender inline, no upload, explicit confirmation, 20-click exactly-once debt, cancellation after start with reason, admin/client PNG sharing mocked without sending, unsupported save, user-abort no download, long cancellation reason, mobile editor bounds, unchanged cancelled balance.',
  );
} finally {
  await browser.close();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
}
