import assert from 'node:assert/strict';
import type { Page } from '@playwright/test';
export async function assertContinuousPresentation(
  page: Page,
  appearance: string,
  theme: string,
  width: number,
) {
  const result = await page.locator('.purchase-continuous').evaluate((section) => {
    const background = getComputedStyle(section).getPropertyValue('--pc-paper').trim();
    const rows = [...section.querySelectorAll<HTMLElement>('.purchase-row')];
    const fonts = rows.map((row) => getComputedStyle(row.querySelector('.purchase-type-text')!).fontSize);
    const colors = rows.map((row) => getComputedStyle(row.querySelector('.purchase-type-text')!).color);
    const backgrounds = rows.map(
      (row) => getComputedStyle(row.querySelector('.purchase-type-text')!).backgroundColor,
    );
    const overflow = rows
      .flatMap((row) => [...row.querySelectorAll<HTMLElement>('span[dir=ltr]')])
      .some((cell) => {
        const style = getComputedStyle(cell),
          canvas = document.createElement('canvas'),
          ctx = canvas.getContext('2d')!;
        ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        return (
          ctx.measureText(cell.textContent!.trim()).width >
          cell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) + 2
        );
      });
    const date = rows.at(-1)!.querySelector('time')!;
    const vodafoneHeading = section.querySelector('.purchase-grid-head')!.children[9].getBoundingClientRect();
    const vodafoneTotal = section.querySelector('.purchase-footer-fx')!.getBoundingClientRect();
    const controls = section.querySelector('.purchase-head-actions')!,
      controlRects = [...controls.children].map((e) => e.getBoundingClientRect());
    const sidebar = document.querySelector('.sidebar')!,
      nav = [...sidebar.querySelectorAll('nav button')].map((e) => e.getBoundingClientRect());
    return {
      background,
      fonts,
      colors,
      backgrounds,
      overflow,
      dateHeight: date.getBoundingClientRect().height,
      vodafoneAligned:
        Math.abs(vodafoneHeading.x - vodafoneTotal.x) < 2 &&
        Math.abs(vodafoneHeading.width - vodafoneTotal.width) < 2,
      sidebarWidth: sidebar.getBoundingClientRect().width,
      navHeights: nav.map((box) => box.height),
      oneControlRow: controlRects.every(
        (box) => Math.abs(box.y + box.height / 2 - controlRects[0].y - controlRects[0].height / 2) < 4,
      ),
    };
  });
  const luminance = (color: string) => {
    const hex =
      color.startsWith('#') && color.length === 4
        ? color
            .slice(1)
            .split('')
            .map((part) => part + part)
            .join('')
        : color.slice(1);
    const rgb = color.startsWith('#')
      ? hex.match(/.{2}/g)!.map((part) => parseInt(part, 16))
      : color
          .match(/[\d.]+/g)!
          .slice(0, 3)
          .map(Number);
    const linear = rgb.map((n) => {
      const v = n / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  };
  const bg = luminance(result.background);
  assert.equal(bg < 0.1, theme === 'dark', `${appearance}/${theme}: correct opaque theme background`);
  assert.equal(new Set(result.fonts).size, 1, 'all saved type names use one font size');
  assert.ok(
    result.backgrounds.every((value) => value === 'rgba(0, 0, 0, 0)'),
    'type color belongs to text only',
  );
  for (const color of new Set(result.colors)) {
    const fg = luminance(color),
      contrast = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    assert.ok(
      contrast >= 4.5,
      `${appearance}/${theme}: type text contrast ${contrast} (${color} on ${result.background})`,
    );
  }
  assert.equal(result.overflow, false, `${appearance}/${width}: every numeric value fits its cell`);
  assert.ok(result.dateHeight < 26, 'weekday, date and time share one horizontal line');
  assert.ok(
    result.vodafoneAligned,
    `${appearance}/${width}: cumulative Vodafone remaining belongs under the Vodafone column`,
  );
  if (width > 900) {
    assert.ok(result.oneControlRow, 'all tools share one horizontal row below the ledger');
    if (appearance === 'cockpit') {
      assert.equal(result.sidebarWidth, 192);
      assert.ok(
        Math.max(...result.navHeights) - Math.min(...result.navHeights) < 2,
        'right navigation items have equal heights',
      );
    }
  }
}
