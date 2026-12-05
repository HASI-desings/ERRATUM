import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy, PageViewport, RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type { PDFDocumentProxy, PDFPageProxy, PageViewport, RenderTask };

const base = import.meta.env.BASE_URL;

export function loadPdf(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  return pdfjs.getDocument({
    data: bytes,
    cMapUrl: `${base}vendor/pdfjs/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}vendor/pdfjs/standard_fonts/`,
    enableXfa: false,
  }).promise;
}

export interface Raster {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  viewport: PageViewport;
  canvas: HTMLCanvasElement;
}

/** Renders a page into an offscreen canvas at the given scale. */
export async function rasterize(page: PDFPageProxy, scale: number): Promise<Raster> {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is not available.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport, background: '#ffffff' }).promise;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { data: img.data, width: canvas.width, height: canvas.height, viewport, canvas };
}

/** Bounding box (in viewport pixels) of user-space quads. */
export function quadsToBox(viewport: PageViewport, quads: number[][], pad = 0): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of quads) {
    for (let i = 0; i < 8; i += 2) {
      const [px, py] = viewport.convertToViewportPoint(q[i], q[i + 1]);
      x0 = Math.min(x0, px);
      y0 = Math.min(y0, py);
      x1 = Math.max(x1, px);
      y1 = Math.max(y1, py);
    }
  }
  return { x0: Math.floor(x0 - pad), y0: Math.floor(y0 - pad), x1: Math.ceil(x1 + pad), y1: Math.ceil(y1 + pad) };
}

/** Quad (8 numbers, user space) converted to a viewport-space polygon. */
export function quadToPoints(viewport: PageViewport, q: number[]): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < 8; i += 2) pts.push(viewport.convertToViewportPoint(q[i], q[i + 1]) as [number, number]);
  return pts;
}
