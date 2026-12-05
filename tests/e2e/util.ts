import { expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const FIX = join(import.meta.dirname, '..', 'fixtures', 'out');
export const fixture = (name: string) => join(FIX, name);

export async function openFixture(page: Page, name: string) {
  await page.goto('/');
  await page.setInputFiles('[data-testid=file-input]', fixture(name));
  await expect(page.locator('.page[data-page="0"] canvas')).toBeVisible();
}

export async function find(page: Page, query: string) {
  const input = page.getByLabel('Find', { exact: true });
  if (!(await input.isVisible())) await page.keyboard.press('ControlOrMeta+f');
  await input.fill(query);
}

/** Waits until the search for exactly this query has finished across the document. */
export async function searchDone(page: Page, query: string, timeout = 60_000) {
  const count = page.getByTestId('match-count');
  await expect(count).toHaveAttribute('data-query', query, { timeout });
  await expect(count).toHaveAttribute('data-running', 'false', { timeout });
}

/** Opens the inline editor on the first match of a word by clicking its highlight. */
export async function clickMatch(page: Page, query: string) {
  await find(page, query);
  await searchDone(page, query);
  const box = await page.locator('.hl-active').first().boundingBox();
  if (!box) throw new Error('no highlight');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

export async function matchCount(page: Page): Promise<{ active: number; total: number } | null> {
  const t = (await page.getByTestId('match-count').textContent()) ?? '';
  const m = /(\d+)\s*\/\s*(\d+)/.exec(t);
  return m ? { active: Number(m[1]), total: Number(m[2]) } : null;
}

export async function expectCount(page: Page, total: number) {
  await expect.poll(async () => (await matchCount(page))?.total ?? 0).toBe(total);
}

/** Clicks a point given in PDF user space on a page. */
export async function clickPdf(page: Page, pageIndex: number, x: number, y: number, pageHeight: number, pageWidth: number, clickCount = 1) {
  const el = page.locator(`.page[data-page="${pageIndex}"]`);
  const box = await el.boundingBox();
  if (!box) throw new Error('page not visible');
  const s = box.width / pageWidth;
  await page.mouse.click(box.x + x * s, box.y + (pageHeight - y) * s, { clickCount });
}

export async function exportBytes(page: Page): Promise<Uint8Array> {
  await page.getByTestId('export').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download').click()]);
  const path = await dl.path();
  return new Uint8Array(await readFile(path));
}
