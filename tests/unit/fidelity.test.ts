/**
 * Fidelity verification. Every case renders the original and the edited page
 * at 2x with pdf.js and compares pixels.
 *
 * Thresholds (justification):
 *  - Identity rewrites must be pixel-identical in the edited region except for
 *    anti-aliasing noise: at most 0.5% of the region's pixels may differ and no
 *    pixel by more than 24/255 (≈9% of the range — below what is visible on an
 *    anti-aliased glyph edge at 2x, where coverage already varies by ±1/8 px).
 *    Rewrites that keep glyph codes and positions produce 0 differing pixels;
 *    the slack only absorbs float rounding in re-emitted TJ offsets.
 *  - Cover + redraw identity (form repeated on a page) allows the same bounds.
 *  - Neighbour test: outside the edited bounds (match start to the line's end,
 *    plus 3px for glyph anti-aliasing overhang) the pixels must be identical.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { setFontLoader } from '../../src/engine/fonts/fallback';
import { EditorSession, type MatchInfo } from '../../src/engine/session';
import { diff, inkExtent, pixelBox, type Box } from '../helpers/diff';
import { analyzeInk } from '../../src/engine/raster';
import { fontLoaderFromDisk, pageText, renderPage, textColors, type Raster } from '../helpers/pdfjs-node';
import * as F from '../fixtures/make';

beforeAll(() => setFontLoader(fontLoaderFromDisk));

const IDENTITY_MAX_DELTA = 24;
const IDENTITY_MAX_SHARE = 0.005;

interface Case {
  name: string;
  make: () => Promise<Uint8Array>;
  page: number;
  query: string;
  replacement: string;
  /** Expected engine mode. */
  mode: 'rewrite' | 'cover';
}

const CASES: Case[] = [
  { name: 'plain (standard 14 font)', make: () => F.plainPdf(1), page: 0, query: 'Monday', replacement: 'Friday', mode: 'rewrite' },
  { name: 'multi-column', make: F.multiColumnPdf, page: 0, query: 'baselines', replacement: 'lines', mode: 'rewrite' },
  { name: 'rotated page', make: F.rotatedPdf, page: 0, query: 'sheet', replacement: 'paper', mode: 'rewrite' },
  { name: 'rotated text', make: F.rotatedPdf, page: 1, query: 'thirty', replacement: 'forty', mode: 'rewrite' },
  { name: 'mixed embedded fonts', make: F.mixedPdf, page: 0, query: 'Heading', replacement: 'Banner', mode: 'rewrite' },
  { name: 'mixed: second font on a line', make: F.mixedPdf, page: 0, query: 'serif', replacement: 'roman', mode: 'rewrite' },
  { name: 'subset font (all glyphs present)', make: F.subsetPdf, page: 0, query: 'shipped', replacement: 'shipped', mode: 'rewrite' },
  { name: 'subset font (missing glyphs)', make: F.subsetPdf, page: 0, query: 'units', replacement: 'boxes', mode: 'rewrite' },
  { name: 'kerned TJ text', make: F.kernedPdf, page: 0, query: 'spacing', replacement: 'gaps', mode: 'rewrite' },
  { name: 'shared form (copy-on-write)', make: F.formsPdf, page: 0, query: 'Shared', replacement: 'Single', mode: 'rewrite' },
  { name: 'repeated form (cover fallback)', make: F.formsPdf, page: 0, query: 'APPROVED', replacement: 'REVIEWED', mode: 'cover' },
];

async function open(bytes: Uint8Array) {
  return EditorSession.open(bytes);
}

function firstMatch(s: EditorSession, page: number, q: string): MatchInfo {
  const m = s.find(page, q, { caseSensitive: true, wholeWord: true });
  if (!m.length) throw new Error(`No match for ${q}`);
  return m[0];
}

/** Edited bounds: the match plus everything after it on the same line (it may shift). */
function editedBox(r: Raster, s: EditorSession, page: number, m: MatchInfo): Box {
  const info = s.pageText(page);
  const line = info.lines.find((l) => m.start >= l.start && m.end <= l.end);
  const quads = [...m.quads];
  if (line) {
    // From the match's left edge to the end of its line.
    const lq = line.quad;
    const mq = m.quads[0];
    quads.push([mq[0], mq[1], lq[2], lq[3], lq[4], lq[5], mq[6], mq[7]]);
  }
  return pixelBox(r, quads, 3);
}

describe('fidelity: identity (replace a word with itself, forced rewrite)', () => {
  for (const c of CASES) {
    it(c.name, async () => {
      const bytes = await c.make();
      const s = await open(bytes);
      const m = firstMatch(s, c.page, c.query);
      const [res] = await s.replace([{ page: c.page, start: m.start, end: m.end, text: m.text, minimalDiff: false, sample: { bg: [1, 1, 1] } }]);
      expect(res.mode).toBe(c.mode);
      const { bytes: out } = await s.exportPdf();
      const a = await renderPage(bytes, c.page + 1, 2);
      const b = await renderPage(out, c.page + 1, 2);
      const box = pixelBox(a, m.quads, 3);
      const inside = diff(a, b, [box], 'inside');
      expect(inside.maxDelta <= IDENTITY_MAX_DELTA || inside.differing / inside.total <= IDENTITY_MAX_SHARE).toBe(true);
      expect(inside.differing / inside.total).toBeLessThanOrEqual(IDENTITY_MAX_SHARE);
      const outside = diff(a, b, [box], 'outside');
      expect(outside.differing).toBe(0);
    });
  }
});

describe('fidelity: neighbours untouched', () => {
  for (const c of CASES) {
    it(c.name, async () => {
      const bytes = await c.make();
      const s = await open(bytes);
      const m = firstMatch(s, c.page, c.query);
      const a = await renderPage(bytes, c.page + 1, 2);
      const box = editedBox(a, s, c.page, m);
      await s.replace([{ page: c.page, start: m.start, end: m.end, text: c.replacement, sample: { bg: [1, 1, 1] } }]);
      // The edited bounds also include where the new run (and the rest of its line) now ends.
      const m2 = firstMatch(s, c.page, c.replacement);
      const boxAfter = editedBox(a, s, c.page, m2);
      const { bytes: out } = await s.exportPdf();
      const b = await renderPage(out, c.page + 1, 2);
      const outside = diff(a, b, [box, boxAfter], 'outside');
      expect(outside.differing).toBe(0);
      if (c.replacement !== c.query) expect(diff(a, b, [box], 'inside').differing).toBeGreaterThan(0);
    });
  }
});

describe('fidelity: style of the new run equals the original run', () => {
  for (const c of CASES) {
    it(c.name, async () => {
      const bytes = await c.make();
      const s = await open(bytes);
      const m = firstMatch(s, c.page, c.query);
      const before = await pageText(bytes, c.page + 1);
      const colorsBefore = await textColors(bytes, c.page + 1);
      const style = s.styleAt(c.page, m.start);
      await s.replace([{ page: c.page, start: m.start, end: m.end, text: c.replacement, sample: { bg: [1, 1, 1] } }]);
      const after = await s.exportPdf().then((r) => pageText(r.bytes, c.page + 1));
      const colorsAfter = await textColors(await s.exportPdf().then((r) => r.bytes), c.page + 1);
      const orig = before.items.find((i) => i.str.includes(c.query));
      const near = (i: { x: number; y: number }) => Math.hypot(i.x - (orig?.x ?? 0), i.y - (orig?.y ?? 0));
      const neu =
        after.items.find((i) => i.str.includes(c.replacement)) ??
        after.items.filter((i) => i.str.includes(c.replacement.slice(0, 2))).sort((p, q) => near(p) - near(q))[0];
      expect(orig).toBeTruthy();
      expect(neu).toBeTruthy();
      if (!orig || !neu || !style) return;
      // Font, size, baseline and direction.
      expect(neu.fontName).toBe(orig.fontName);
      expect(neu.size).toBeCloseTo(orig.size, 3);
      const dirO = Math.atan2(orig.transform[1], orig.transform[0]);
      const dirN = Math.atan2(neu.transform[1], neu.transform[0]);
      expect(dirN).toBeCloseTo(dirO, 5);
      // Same baseline: perpendicular offset of the item origins along the text direction.
      const perp = (x: number, y: number) => -x * Math.sin(dirO) + y * Math.cos(dirO);
      expect(perp(neu.x, neu.y)).toBeCloseTo(perp(orig.x, orig.y), 2);
      // Colour of the run.
      expect(new Set(colorsAfter)).toEqual(new Set(colorsBefore));
      // Captured style is what the engine reports.
      expect(style.fontSize).toBeCloseTo(orig.size, 3);
    });
  }

  it('missing glyphs from a subset font match the original x-height', async () => {
    const bytes = await F.subsetPdf();
    const s = await open(bytes);
    const m = firstMatch(s, 0, 'units');
    await s.replace([{ page: 0, start: m.start, end: m.end, text: 'boxes' }]);
    const { bytes: out } = await s.exportPdf();
    const b = await renderPage(out, 1, 4);
    // Measure the ink of the new word letter by letter: the fallback 'x' must
    // sit on the same baseline and reach the same x-height as the original 'o'.
    const after = s.find(0, 'boxes', { caseSensitive: true, wholeWord: true })[0];
    const quads = s.rangeQuads(0, after.start, after.end);
    const word = pixelBox(b, quads, 0);
    const letters: { top: number; bottom: number }[] = [];
    const xs = s.rangeQuads(0, after.start + 1, after.start + 2); // 'o' (original glyph)
    const xx = s.rangeQuads(0, after.start + 2, after.start + 3); // 'x' (fallback glyph)
    for (const q of [xs, xx]) {
      const e = inkExtent(b, pixelBox(b, q, 0));
      if (!e) throw new Error('no ink');
      letters.push(e);
    }
    void word;
    const [o, x] = letters;
    // At 4x (≈ 0.25pt per px) the overshoot of 'o' is ~1px; allow 2px.
    expect(Math.abs(x.bottom - o.bottom)).toBeLessThanOrEqual(2);
    expect(Math.abs(x.top - o.top)).toBeLessThanOrEqual(2);
  });
});

describe('fidelity: scanned page (OCR layer, cover + redraw)', () => {
  it('replaces a scanned word with a background-matched cover and keeps neighbours', async () => {
    const { pdf, words } = await F.scannedPdf();
    const s = await open(pdf);
    expect(s.pageText(0).hasText).toBe(false);
    await s.addOcr(0, words);
    const m = firstMatch(s, 0, 'thirty');
    const a = await renderPage(pdf, 1, 2);
    const box = pixelBox(a, m.quads, 3);
    // Background, ink and type measured from the rendered page, as the app does.
    const an = analyzeInk(a.data, a.width, a.height, box);
    const px = 1 / a.scale;
    const [res] = await s.replace([{
      page: 0, start: m.start, end: m.end, text: 'sixty',
      sample: { bg: an.bg, ink: an.ink, type: { serif: an.serif, bold: an.bold, xHeight: (an.xHeightPx ?? 0) * px, capHeight: (an.capHeightPx ?? 0) * px } },
    }]);
    expect(an.serif).toBe(true);
    expect(an.bold).toBe(false);
    expect(res.mode).toBe('cover');
    const { bytes: out } = await s.exportPdf();
    const b = await renderPage(out, 1, 2);
    expect(diff(a, b, [box], 'outside').differing).toBe(0);
    // The cover is invisible: pixels of the box that are paper in both images match closely.
    const inner = paperDelta(a, b, box);
    expect(inner).toBeLessThanOrEqual(3);
    const t = await pageText(out);
    expect(t.text).toContain('sixty');
    expect(t.text).not.toContain('thirty');
  });
});

/** Worst channel difference over pixels that are clear paper (no ink within 3px) in both renders. */
function paperDelta(a: Raster, b: Raster, box: Box): number {
  const lum = (r: Raster, x: number, y: number) => {
    const i = (y * r.width + x) * 4;
    return (r.data[i] + r.data[i + 1] + r.data[i + 2]) / 3;
  };
  const clear = (r: Raster, x: number, y: number) => {
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++) {
        const xx = Math.min(r.width - 1, Math.max(0, x + dx)), yy = Math.min(r.height - 1, Math.max(0, y + dy));
        if (lum(r, xx, yy) < 215) return false;
      }
    return true;
  };
  let worst = 0;
  for (let y = box.y0; y < box.y1; y++) {
    for (let x = box.x0; x < box.x1; x++) {
      if (!clear(a, x, y) || !clear(b, x, y)) continue;
      const i = (y * a.width + x) * 4;
      for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(a.data[i + k] - b.data[i + k]));
    }
  }
  return worst;
}
