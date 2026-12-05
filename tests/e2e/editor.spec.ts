import { expect, test } from '@playwright/test';
import { allText, openPdf, pageText } from '../helpers/pdfjs-node';
import { PASSWORD } from '../fixtures/make';
import { clickMatch, expectCount, exportBytes, find, matchCount, openFixture, searchDone } from './util';

test('opens a PDF from the file picker and finds text with options', async ({ page }) => {
  await openFixture(page, 'plain.pdf');
  await expect(page.locator('.doc-name')).toHaveText('plain.pdf');
  await find(page, 'erratum');
  await expectCount(page, 10);
  await expect(page.locator('.hl-active')).toHaveCount(1);
  await page.getByLabel('Match case').click();
  await expectCount(page, 4);
  await page.getByLabel('Whole words only').click();
  await expectCount(page, 2);
  await page.getByLabel('Next match').click();
  expect((await matchCount(page))?.active).toBe(2);
  await page.getByLabel('Previous match').click();
  await page.getByLabel('Previous match').click();
  expect((await matchCount(page))?.active).toBe(2);
});

test('inline edit, undo and redo with the keyboard, export holds only the new text', async ({ page }) => {
  await openFixture(page, 'plain.pdf');
  await clickMatch(page, 'Monday');
  const input = page.locator('.inline-editor input');
  await expect(input).toHaveValue(/^Monday/);
  await input.fill((await input.inputValue()).replace('Monday', 'Friday'));
  await input.press('Enter');
  await expect(page.locator('.doc-meta')).toContainText('1 edit');
  await find(page, 'Friday');
  await expectCount(page, 1);
  await page.keyboard.press('Escape');
  await page.locator('.viewer').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('.doc-meta')).not.toContainText('edit');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(page.locator('.doc-meta')).toContainText('1 edit');
  const out = await exportBytes(page);
  const first = (await pageText(out, 1)).text;
  expect(first).toContain('shipped to the warehouse on Friday.');
  expect(first).not.toContain('Monday');
  expect((await pageText(out, 2)).text).toContain('on Monday.');
});

test('replace current, replace next and Replace All with a deselected match', async ({ page }) => {
  await openFixture(page, 'plain.pdf');
  await find(page, 'fox');
  await expectCount(page, 2);
  await page.getByLabel('Replace with').fill('cat');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expectCount(page, 1);
  await find(page, 'editor');
  await expectCount(page, 2);
  await page.getByLabel('Replace with').fill('proofreader');
  await page.getByRole('button', { name: /^All/ }).click();
  const rows = page.getByTestId('replace-list').getByRole('checkbox');
  await expect(rows).toHaveCount(2);
  await rows.nth(1).click();
  await expect(page.getByTestId('confirm-replace-all')).toHaveText('Replace 1');
  await page.getByTestId('confirm-replace-all').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectCount(page, 1);
  const out = await exportBytes(page);
  const text = await allText(out);
  expect(text.match(/cat jumps/g)?.length).toBe(1);
  expect(text.match(/fox jumps/g)?.length).toBe(1);
  expect(text.match(/proofreader for any/g)?.length).toBe(1);
  expect(text.match(/editor for any/g)?.length).toBe(1);
});

test('locked PDF: wrong then right password, export keeps or drops the password', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('[data-testid=file-input]', 'tests/fixtures/out/locked.pdf');
  const pw = page.getByLabel('Password');
  await pw.fill('wrong');
  await pw.press('Enter');
  await expect(page.getByText('That password did not open it')).toBeVisible();
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByLabel('Password').press('Enter');
  await expect(page.locator('.page[data-page="0"] canvas')).toBeVisible();
  await find(page, 'Monday');
  await searchDone(page, 'Monday');
  const n = (await matchCount(page))?.total ?? 0;
  expect(n).toBeGreaterThan(0);
  await page.getByLabel('Replace with').fill('public');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expectCount(page, n - 1);
  const locked = await exportBytes(page);
  await expect(openPdf(locked)).rejects.toThrow();
  expect(await allText(locked, PASSWORD)).toContain('on public');
  await page.getByRole('switch').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download').click()]);
  const open = new Uint8Array(await (await import('node:fs/promises')).readFile((await dl.path()) as string));
  expect(await allText(open)).toContain('on public');
});

test('scanned page is recognised on device, then searched and corrected', async ({ page }) => {
  await openFixture(page, 'scanned.pdf');
  await expect(page.locator('.page-ocr')).toHaveCount(0, { timeout: 90_000 });
  await find(page, 'thirty');
  await expectCount(page, 1);
  await page.getByLabel('Replace with').fill('sixty');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByText('Redrawn to match the scan')).toBeVisible();
  await page.getByTestId('export').click();
  await expect(page.getByTestId('fallback-note')).toContainText('Page 1');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download').click()]);
  const bytes = new Uint8Array(await (await import('node:fs/promises')).readFile((await dl.path()) as string));
  const text = await allText(bytes);
  expect(text).toContain('sixty');
  expect(text).not.toContain('thirty');
});

test('200 pages: fast open, virtualised rendering, streaming cancellable search', async ({ page }) => {
  const t0 = Date.now();
  await openFixture(page, 'big-200.pdf');
  const openMs = Date.now() - t0;
  expect(openMs).toBeLessThan(15_000);
  await expect(page.locator('.page')).toHaveCount(200);
  // Only pages near the viewport carry canvases.
  expect(await page.locator('.page canvas').count()).toBeLessThanOrEqual(8);
  const t1 = Date.now();
  await find(page, 'fox');
  await expect.poll(async () => (await matchCount(page))?.total ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
  const firstMs = Date.now() - t1;
  await searchDone(page, 'fox');
  const fullMs = Date.now() - t1;
  const total = (await matchCount(page))?.total ?? 0;
  expect(total).toBeGreaterThan(200);
  // A new query cancels the running search and starts over.
  await find(page, 'lazy dog');
  await find(page, 'jumps over');
  await searchDone(page, 'jumps over');
  expect((await matchCount(page))?.total).toBeGreaterThan(0);
  // Jump to the last match: the viewer scrolls there and renders it.
  await page.getByLabel('Previous match').click();
  await expect(page.locator('.page[data-page="199"] canvas')).toBeVisible();
  expect(await page.locator('.page canvas').count()).toBeLessThanOrEqual(10);
  test.info().annotations.push({ type: 'perf', description: `open ${openMs} ms, first match ${firstMs} ms, full search ${fullMs} ms` });
  expect(firstMs).toBeLessThan(5_000);
});
