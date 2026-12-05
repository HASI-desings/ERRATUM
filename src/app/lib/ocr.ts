import type { Worker as TesseractWorker, Line } from 'tesseract.js';
import type { OcrWord } from '../../engine';
import type { PageViewport } from './pdfjs';

const base = import.meta.env.BASE_URL;
let workerPromise: Promise<TesseractWorker> | null = null;

/** Lazily starts Tesseract with language data bundled with the app (no CDN). */
function getWorker(): Promise<TesseractWorker> {
  workerPromise ??= import('tesseract.js').then(({ createWorker }) =>
    createWorker('eng', 1, {
      workerPath: `${base}vendor/tesseract/worker.min.js`,
      corePath: `${base}vendor/tesseract/`,
      langPath: `${base}vendor/tesseract/`,
      gzip: true,
      workerBlobURL: false,
      cacheMethod: 'none',
    }),
  );
  return workerPromise;
}

export const OCR_SCALE = 3;

/**
 * Recognises words on a rendered page and converts them to user-space
 * baseline boxes for the engine's invisible text layer.
 */
export async function recognise(canvas: HTMLCanvasElement, viewport: PageViewport): Promise<OcrWord[]> {
  const worker = await getWorker();
  const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false, hocr: false, tsv: false });
  const words: OcrWord[] = [];
  for (const block of data.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const line of para.lines) words.push(...lineWords(line, viewport));
    }
  }
  return words;
}

function lineWords(line: Line, viewport: PageViewport): OcrWord[] {
  const out: OcrWord[] = [];
  const bl = line.baseline;
  const slope = bl.x1 !== bl.x0 ? (bl.y1 - bl.y0) / (bl.x1 - bl.x0) : 0;
  const baseAt = (x: number) => bl.y0 + (x - bl.x0) * slope;
  const sizePx = line.rowAttributes?.rowHeight > 0 ? line.rowAttributes.rowHeight : (line.bbox.y1 - line.bbox.y0) * 0.9;
  for (const w of line.words) {
    const text = w.text.trim();
    if (!text || w.confidence < 30) continue;
    const y = baseAt(w.bbox.x0);
    const [x0, y0] = viewport.convertToPdfPoint(w.bbox.x0, y) as [number, number];
    const [x1, y1] = viewport.convertToPdfPoint(w.bbox.x1, baseAt(w.bbox.x1)) as [number, number];
    out.push({ text, x: x0, y: y0, width: Math.hypot(x1 - x0, y1 - y0), size: sizePx / viewport.scale });
  }
  return out;
}
