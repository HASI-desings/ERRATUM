import type { Raster } from './pdfjs-node';

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Pixel-space bounding box of user-space quads, grown by `pad` px. */
export function pixelBox(r: Raster, quads: number[][], pad: number): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of quads) {
    for (let i = 0; i < 8; i += 2) {
      const [px, py] = r.toPixel(q[i], q[i + 1]);
      x0 = Math.min(x0, px);
      y0 = Math.min(y0, py);
      x1 = Math.max(x1, px);
      y1 = Math.max(y1, py);
    }
  }
  return {
    x0: Math.max(0, Math.floor(x0 - pad)),
    y0: Math.max(0, Math.floor(y0 - pad)),
    x1: Math.min(r.width, Math.ceil(x1 + pad)),
    y1: Math.min(r.height, Math.ceil(y1 + pad)),
  };
}

export interface DiffStats {
  differing: number;
  total: number;
  maxDelta: number;
  meanDelta: number;
}

const inBox = (b: Box, x: number, y: number) => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1;

/** Compares two rasters inside (or outside) a set of boxes. */
export function diff(a: Raster, b: Raster, boxes: Box[], mode: 'inside' | 'outside'): DiffStats {
  if (a.width !== b.width || a.height !== b.height) throw new Error('Raster sizes differ');
  let differing = 0, total = 0, maxDelta = 0, sum = 0;
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const inside = boxes.some((bx) => inBox(bx, x, y));
      if ((mode === 'inside') !== inside) continue;
      const i = (y * a.width + x) * 4;
      const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
      total++;
      sum += d;
      if (d > 0) differing++;
      if (d > maxDelta) maxDelta = d;
    }
  }
  return { differing, total, maxDelta, meanDelta: total ? sum / total : 0 };
}

/** Ink rows (y) of dark pixels in a box: returns [top, bottom] in px or null. */
export function inkExtent(r: Raster, box: Box, threshold = 128): { top: number; bottom: number; left: number; right: number } | null {
  let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity;
  for (let y = box.y0; y < box.y1; y++) {
    for (let x = box.x0; x < box.x1; x++) {
      const i = (y * r.width + x) * 4;
      const lum = (r.data[i] + r.data[i + 1] + r.data[i + 2]) / 3;
      if (lum < threshold) {
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
  }
  return Number.isFinite(top) ? { top, bottom, left, right } : null;
}
