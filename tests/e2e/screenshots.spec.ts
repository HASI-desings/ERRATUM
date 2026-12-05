import { test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { find, fixture, searchDone } from './util';

const OUT = join(import.meta.dirname, '..', '..', 'docs', 'screenshots');

const FORMS = [
  { name: 'desktop', viewport: { width: 1440, height: 900 }, isMobile: false },
  { name: 'phone', viewport: { width: 390, height: 844 }, isMobile: true },
] as const;

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1300);
}

for (const scheme of ['light', 'dark'] as const) {
  for (const form of FORMS) {
    test(`${form.name} ${scheme}`, async ({ browser }) => {
      await mkdir(OUT, { recursive: true });
      const ctx = await browser.newContext({ viewport: form.viewport, deviceScaleFactor: 2, isMobile: form.isMobile, hasTouch: form.isMobile, colorScheme: scheme });
      const page = await ctx.newPage();
      const shot = (state: string) => page.screenshot({ path: join(OUT, `${state}-${form.name}-${scheme}.png`) });

      await page.goto('/');
      // Put a document on the desk so the recents shelf is shown.
      await page.setInputFiles('[data-testid=file-input]', fixture('showcase.pdf'));
      await page.locator('.page[data-page="0"] canvas').waitFor();
      await page.getByLabel('Erratum home').click();
      await page.getByTestId('open-file').waitFor();
      await settle(page);
      await shot('empty');

      await page.setInputFiles('[data-testid=file-input]', fixture('showcase.pdf'));
      await page.locator('.page[data-page="0"] canvas').waitFor();
      await find(page, 'year');
      await searchDone(page, 'year');
      await page.getByLabel('Replace with').fill('season');
      await settle(page);
      await shot('find');

      await page.getByRole('button', { name: /^All/ }).click();
      await settle(page);
      await shot('replace-all');
      await page.getByRole('button', { name: 'Cancel' }).click();

      const box = await page.locator('.hl-active').first().boundingBox();
      if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.locator('.inline-editor input').fill('decade');
      await settle(page);
      await shot('inline-edit');
      await ctx.close();
    });
  }
}
