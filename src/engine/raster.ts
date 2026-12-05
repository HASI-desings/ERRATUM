/**
 * Pixel analysis of rendered pages: background/ink colour sampling for covers,
 * and type measurements of scanned words (x-height, serif, weight).
 * Pure functions over RGBA buffers, shared by the app and the tests.
 */
import type { RGB } from './model/types';

export interface PixelBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface InkAnalysis {
  bg: RGB;
  ink: RGB;
  /** Measurements in pixels (relative to the box). */
  xHeightPx?: number;
  capHeightPx?: number;
  serif: boolean;
  bold: boolean;
}

const lumAt = (d: Uint8ClampedArray, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

function median(v: number[]): number {
  if (!v.length) return 0;
  const s = v.slice().sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** Median colour of a ring of pixels just outside the box (the paper around a word). */
export function sampleBackground(data: Uint8ClampedArray, width: number, height: number, box: PixelBox, ring = 4): RGB {
  const r: number[] = [], g: number[] = [], b: number[] = [];
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 4;
    r.push(data[i]);
    g.push(data[i + 1]);
    b.push(data[i + 2]);
  };
  for (let k = 1; k <= ring; k++) {
    for (let x = box.x0 - k; x <= box.x1 + k; x++) {
      push(x, box.y0 - k);
      push(x, box.y1 + k);
    }
    for (let y = box.y0 - k; y <= box.y1 + k; y++) {
      push(box.x0 - k, y);
      push(box.x1 + k, y);
    }
  }
  // Ignore dark outliers (neighbouring ink) by taking the median of the lighter 70%.
  const lum = r.map((_, i) => 0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i]);
  const order = lum.map((l, i) => [l, i] as const).sort((p, q) => q[0] - p[0]);
  const keep = order.slice(0, Math.max(1, Math.floor(order.length * 0.7))).map(([, i]) => i);
  return [median(keep.map((i) => r[i])) / 255, median(keep.map((i) => g[i])) / 255, median(keep.map((i) => b[i])) / 255];
}

/**
 * Analyses the ink of one word: colour, x-height/cap-height (px above the
 * baseline row), whether it has serifs and whether it is bold.
 */
export function analyzeInk(data: Uint8ClampedArray, width: number, height: number, box: PixelBox, baselineY?: number): InkAnalysis {
  const bg = sampleBackground(data, width, height, box);
  const bgLum = 0.299 * bg[0] * 255 + 0.587 * bg[1] * 255 + 0.114 * bg[2] * 255;
  const thr = bgLum * 0.6;
  const x0 = Math.max(0, box.x0), x1 = Math.min(width, box.x1), y0 = Math.max(0, box.y0), y1 = Math.min(height, box.y1);
  const inkR: number[] = [], inkG: number[] = [], inkB: number[] = [];
  const tops: number[] = [], bottoms: number[] = [];
  const rowCover = new Array(Math.max(0, y1 - y0)).fill(0);
  let inkCount = 0;
  for (let x = x0; x < x1; x++) {
    let top = -1, bottom = -1;
    for (let y = y0; y < y1; y++) {
      const i = (y * width + x) * 4;
      if (lumAt(data, i) < thr) {
        if (top < 0) top = y;
        bottom = y;
        rowCover[y - y0]++;
        inkCount++;
        if (lumAt(data, i) < bgLum * 0.35) {
          inkR.push(data[i]);
          inkG.push(data[i + 1]);
          inkB.push(data[i + 2]);
        }
      }
    }
    if (top >= 0) {
      tops.push(top);
      bottoms.push(bottom);
    }
  }
  const ink: RGB = inkR.length ? [median(inkR) / 255, median(inkG) / 255, median(inkB) / 255] : [0, 0, 0];
  if (!tops.length) return { bg, ink, serif: false, bold: false };
  const base = baselineY ?? median(bottoms);
  const heights = tops.map((t) => base - t + 1).filter((h) => h > 1);
  const sorted = heights.slice().sort((a, b) => a - b);
  // x-height: the dominant (lower) cluster of column heights; cap height: upper percentile.
  const xHeightPx = sorted[Math.floor(sorted.length * 0.35)];
  const capHeightPx = sorted[Math.floor(sorted.length * 0.9)];
  // Serif test: coverage of the row just above the baseline vs mid x-height.
  const rowAt = (y: number) => (y - y0 >= 0 && y - y0 < rowCover.length ? rowCover[y - y0] : 0);
  const footRow = Math.max(rowAt(Math.round(base)), rowAt(Math.round(base) - 1));
  const midRow = rowAt(Math.round(base - xHeightPx / 2));
  const serif = midRow > 0 ? footRow / midRow > 1.3 : false;
  // Weight: ink pixels per column per unit of x-height (stroke thickness proxy).
  const columns = tops.length;
  const density = inkCount / Math.max(1, columns) / Math.max(1, xHeightPx);
  const bold = density > 0.62;
  return { bg, ink, xHeightPx, capHeightPx, serif, bold };
}
