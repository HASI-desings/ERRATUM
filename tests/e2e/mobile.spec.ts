import { expect, test } from '@playwright/test';
import { pageText } from '../helpers/pdfjs-node';
import { exportBytes, find, openFixture, searchDone } from './util';

test('phone: tap a word to edit it, find bar and sheets fit the screen', async ({ page }) => {
  await openFixture(page, 'showcase.pdf');
  await find(page, 'eleven');
  await searchDone(page, 'eleven');
  const box = await page.locator('.hl-active').first().boundingBox();
  if (!box) throw new Error('no highlight');
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  const input = page.locator('.inline-editor input');
  await expect(input).toHaveValue('eleven');
  await input.fill('twelve');
  await page.getByLabel('Apply edit').tap();
  await expect(page.locator('.doc-meta')).toContainText('1 edit');
  const vw = page.viewportSize()?.width ?? 0;
  const bar = await page.locator('.topbar').boundingBox();
  expect(bar?.width).toBeLessThanOrEqual(vw);
  const out = await exportBytes(page);
  const sheet = await page.getByRole('dialog').boundingBox();
  expect(Math.round(sheet?.width ?? 0)).toBe(vw);
  expect((await pageText(out, 1)).text).toContain('published twelve titles');
});
