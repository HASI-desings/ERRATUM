/**
 * Renders the Erratum mark to the PNG icons the manifest and iOS need.
 * Run once after changing the mark: `node scripts/make-icons.mjs`. Output is committed.
 */
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const glyph = `<path d="M513 913Q632 913 714 864Q796 815 842 720.5Q888 626 898 490L302 490Q304 385 342 311Q381 233 454.5 193.5Q528 154 629 154Q674 154 714.5 162Q755 170 794 187Q833 204 872 230L898 175Q839 113 778 68.5Q717 24 651 0Q585 -24 512 -24Q379 -24 279 34Q179 92 123.5 195Q68 298 68 431Q68 566 120.5 675.5Q173 785 272.5 849Q372 913 513 913ZM306 583L654 597Q648 654 635 695Q616 752 581 780.5Q546 809 494 809Q437 809 393.5 778Q350 747 326 680Q312 639 306 583Z" transform="translate(12.15 49.89) scale(0.038 -0.038)" fill="#F4F0E8"/>
  <path d="M10.5 43.5 L45.5 26.5 C51.5 23.6 55.6 18.4 52.6 14.6 C49.8 11 44.2 13.8 46.4 17.6 C48.2 20.6 52.6 20.4 56 18" stroke="#E2402B" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;

const tile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="#141414"/>${glyph}</svg>`;
// Full-bleed square for maskable/iOS icons: the mark sits inside the 80% safe zone.
const bleed = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#141414"/><g transform="translate(32 32) scale(.78) translate(-32 -32)">${glyph}</g></svg>`;

await mkdir(join(root, 'public', 'icons'), { recursive: true });
await writeFile(join(root, 'public', 'favicon.svg'), tile);

const browser = await chromium.launch();
const page = await browser.newPage();
const render = async (svg, size, file) => {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await writeFile(join(root, 'public', 'icons', file), await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }));
};
await render(tile, 192, 'icon-192.png');
await render(tile, 512, 'icon-512.png');
await render(bleed, 512, 'maskable-512.png');
await render(bleed, 180, 'apple-touch-icon.png');
await render(tile, 32, 'favicon-32.png');
await browser.close();
