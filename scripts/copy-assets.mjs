// Copies runtime assets that ship inside npm packages into public/vendor so
// they are served from the app's own origin (offline-capable, no CDN).
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = (...p) => join(root, 'node_modules', ...p);
const out = (...p) => join(root, 'public', 'vendor', ...p);

rmSync(out(), { recursive: true, force: true });
mkdirSync(out('fonts'), { recursive: true });
mkdirSync(out('tesseract'), { recursive: true });
mkdirSync(out('pdfjs'), { recursive: true });

// Replacement-font library (latin + latin-ext WOFF, regular/bold/italic/bold-italic).
const families = [
  'inter', 'roboto', 'open-sans', 'lato', 'source-sans-3', 'source-serif-4', 'noto-sans', 'noto-serif',
  'arimo', 'tinos', 'cousine', 'eb-garamond', 'merriweather', 'jetbrains-mono', 'carlito', 'caladea', 'gelasio',
  'dejavu-sans',
];
const wanted = /-(latin|latin-ext)-(300|400|500|600|700|800)-(normal|italic)\.woff$/;
let fontCount = 0;
for (const fam of families) {
  const dir = nm('@fontsource', fam, 'files');
  if (!existsSync(dir)) throw new Error(`Missing font package @fontsource/${fam}`);
  for (const f of readdirSync(dir)) {
    if (wanted.test(f)) {
      cpSync(join(dir, f), out('fonts', f));
      fontCount++;
    }
  }
}

// OCR: worker, wasm core and English language data, all lazily fetched at runtime.
cpSync(nm('tesseract.js', 'dist', 'worker.min.js'), out('tesseract', 'worker.min.js'));
for (const f of readdirSync(nm('tesseract.js-core'))) {
  if (/^tesseract-core(-simd|-relaxedsimd)?-lstm\.wasm\.js$/.test(f)) cpSync(nm('tesseract.js-core', f), out('tesseract', f));
}
const engDir = nm('@tesseract.js-data', 'eng', '4.0.0_best_int');
cpSync(join(engDir, 'eng.traineddata.gz'), out('tesseract', 'eng.traineddata.gz'));

// pdf.js character maps and standard font data (for CJK/non-embedded fonts).
cpSync(nm('pdfjs-dist', 'cmaps'), out('pdfjs', 'cmaps'), { recursive: true });
cpSync(nm('pdfjs-dist', 'standard_fonts'), out('pdfjs', 'standard_fonts'), { recursive: true });

console.log(`[assets] ${fontCount} font files, tesseract core + eng data, pdf.js cmaps copied.`);
