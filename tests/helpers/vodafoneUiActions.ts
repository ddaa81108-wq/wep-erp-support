import { expect, type Page, type Locator } from '@playwright/test';
export async function prepareTransferCompletion(page: Page, row: Locator, sender: string) {
  const start = row.getByRole('button', { name: 'بدء التنفيذ', exact: true });
  if (await start.count()) {
    await start.click();
    await expect(row).toContainText('جارٍ التنفيذ');
  }
  await row.getByRole('button', { name: 'إتمام العملية', exact: true }).click();
  const editor = page.getByRole('region', { name: 'إتمام الحوالة', exact: true });
  await expect(editor.locator('input[type=file]')).toHaveCount(0);
  await editor.locator('[name=senderPhone]').fill(sender);
  await editor.locator('input[type=checkbox]').check();
  return editor;
}
export async function cancelTransferFromRow(page: Page, row: Locator, reason?: string) {
  await row.getByRole('button', { name: 'إلغاء', exact: true }).click();
  const editor = page.getByRole('region', { name: 'إلغاء الحوالة', exact: true });
  if (reason)
    await editor.getByRole('combobox', { name: 'سبب الإلغاء', exact: true }).selectOption({ label: reason });
  await editor.getByRole('button', { name: 'تأكيد الإلغاء', exact: true }).click();
  await expect(editor).toHaveCount(0);
}
export async function downloadGeneratedReceipt(page: Page, row: Locator, path: string) {
  await row.getByRole('button', { name: 'الوصل / مشاركة', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'وصل العملية', exact: true });
  await expect(viewer.getByRole('img')).toBeVisible();
  const pending = page.waitForEvent('download');
  await viewer.getByRole('button', { name: 'حفظ الصورة', exact: true }).click();
  await (await pending).saveAs(path);
  await viewer.getByRole('button', { name: 'إغلاق', exact: true }).click();
}
