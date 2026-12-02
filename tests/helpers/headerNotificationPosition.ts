import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';

const sections = [
  'قسم ديون العملاء', 'قسم ديون الشركات', 'أمانات ليبية', 'أمانات مصرية',
  'قسم استلامات الديون', 'صفحة المصراوية', 'قسم المشتريات', 'الخزينة',
  'التقارير الذكية', 'الإعدادات',
];

/** Exercise the real shared header after each lazy section stylesheet loads. */
export async function checkHeaderNotifications(page: Page, shell: string, width: number) {
  const originalTheme = await page.locator('html').getAttribute('data-theme');
  const phone = width <= 900;
  async function setTheme(theme: string) {
    if (await page.locator('html').getAttribute('data-theme') === theme) return;
    if (phone) await page.getByRole('button', { name: 'إعدادات العرض', exact: true }).click();
    await page.locator('.header-preference-controls .theme-toggle:not(.shell-appearance-toggle)').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    if (phone) await page.keyboard.press('Escape');
  }
  for (const theme of ['light', 'dark']) {
    await setTheme(theme);
    for (const section of sections) {
      if (phone) await page.locator('.mobile-app-menu').click();
      await page.locator('.sidebar nav').getByRole('button', { name: section, exact: true }).click();
      await expect(page.locator('.dashboard-section-heading')).toHaveText(section);
      await expect.poll(async () => page.locator('.dashboard-utility-bar').evaluate(bar => {
        const actions = bar.querySelector('.dashboard-utility-actions')!;
        const rect = (selector: string) => bar.querySelector(selector)!.getBoundingClientRect();
        const bell = rect('.notification-center > button'), sync = rect('.sync-status');
        const search = rect('.utility-search-group'), bounds = bar.getBoundingClientRect();
        const inside = (box: DOMRect) => box.width > 0 && box.height > 0 &&
          box.left >= bounds.left - 1 && box.right <= bounds.right + 1 &&
          box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 2;
        const apart = (a: DOMRect, b: DOMRect) => a.right <= b.left + 1 || b.right <= a.left + 1 ||
          a.bottom <= b.top + 1 || b.bottom <= a.top + 1;
        const aligned = Math.abs(bell.top + bell.height / 2 - sync.top - sync.height / 2) < 3;
        return getComputedStyle(actions).display === 'flex' && inside(bell) && inside(sync) &&
          aligned && apart(bell, sync) && apart(bell, search) && apart(sync, search);
      }), { message: `${shell}/${theme}/${width}/${section}: bell and sync stay in their own header cell` }).toBe(true);
      const bell = page.locator('.notification-center > button');
      await bell.click();
      await expect(page.locator('.notification-panel')).toBeVisible();
      await bell.click();
      await expect(page.locator('.notification-panel')).toHaveCount(0);
    }
    if (width === 1600 || width === 390)
      await page.locator('.dashboard-utility-bar').screenshot({
        path: `artifacts/header-preferences/notifications-${shell}-${theme}-${width}.png`,
      });
  }
  await setTheme(originalTheme!);
  assert.equal(await page.locator('html').getAttribute('data-theme'), originalTheme);
}
