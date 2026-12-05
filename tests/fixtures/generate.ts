/** Writes the generated PDFs to tests/fixtures/out for the browser tests. Run with `npm run fixtures`. */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { it } from 'vitest';
import * as F from './make';

const out = join(import.meta.dirname, 'out');

it('writes fixtures', async () => {
  await mkdir(out, { recursive: true });
  const files: [string, () => Promise<Uint8Array>][] = [
    ['showcase.pdf', F.showcasePdf],
    ['plain.pdf', () => F.plainPdf(2)],
    ['big-200.pdf', () => F.bigPdf(200)],
    ['locked.pdf', F.lockedPdf],
    ['scanned.pdf', async () => (await F.scannedPdf()).pdf],
    ['subset.pdf', F.subsetPdf],
    ['forms.pdf', F.formsPdf],
  ];
  for (const [name, make] of files) await writeFile(join(out, name), await make());
}, 120_000);
