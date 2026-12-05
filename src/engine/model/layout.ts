/**
 * Groups glyphs into lines (per baseline, split at column gutters) and builds
 * the searchable page text with a char -> glyph index map.
 */
import type { Glyph } from './types';

export interface Line {
  index: number;
  /** Glyph indices sorted along the baseline. */
  glyphs: number[];
  dx: number;
  dy: number;
  /** Perpendicular offset of the baseline. */
  perp: number;
  /** Along-baseline extent of the ink (glyph boxes). */
  start: number;
  end: number;
  fontSize: number;
  charStart: number;
  charEnd: number;
}

export interface PageText {
  text: string;
  /** For every char of `text`, the glyph index it came from, or -1 for synthetic spaces/newlines. */
  charGlyph: Int32Array;
  lines: Line[];
  /** glyph index -> line index (-1 if not placed, e.g. empty text) */
  glyphLine: Int32Array;
  /** glyph index -> primary glyph index for duplicated (fake-bold) shadow glyphs, else -1 */
  shadowOf: Int32Array;
}

export const along = (g: Glyph, dx: number, dy: number) => g.x * dx + g.y * dy;
export const perpOf = (g: Glyph, dx: number, dy: number) => -g.x * dy + g.y * dx;

const isSpace = (s: string) => /^\s+$/.test(s) || s === '\u00a0';

function normaliseGlyphText(t: string): string {
  // Expand compatibility ligatures (ﬁ -> fi) so searching for plain letters works.
  if (/[\ufb00-\ufb06]/.test(t)) return t.normalize('NFKC');
  if (t === '\u00a0') return ' ';
  return Array.from(t).filter((c) => c.charCodeAt(0) >= 0x20 || c === '\t').join('');
}

export function buildPageText(glyphs: Glyph[]): PageText {
  const glyphLine = new Int32Array(glyphs.length).fill(-1);
  const shadowOf = new Int32Array(glyphs.length).fill(-1);
  // 1. Bucket by direction.
  const buckets = new Map<string, Glyph[]>();
  for (const g of glyphs) {
    if (!g.text && g.width <= 0) continue;
    if (g.fontSize <= 0.01) continue;
    const ang = Math.round((Math.atan2(g.dy, g.dx) * 180) / Math.PI);
    const key = String(((ang % 360) + 360) % 360);
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = []));
    b.push(g);
  }
  const rawLines: { glyphs: Glyph[]; dx: number; dy: number; perp: number; fs: number }[] = [];
  for (const [key, list] of buckets) {
    const a = (Number(key) * Math.PI) / 180;
    const dx = Math.cos(a), dy = Math.sin(a);
    // 2. Cluster by baseline offset.
    const sorted = list.slice().sort((p, q) => perpOf(p, dx, dy) - perpOf(q, dx, dy));
    let cur: Glyph[] = [];
    let curPerp = 0;
    const flush = () => {
      if (cur.length) rawLines.push({ glyphs: cur, dx, dy, perp: curPerp, fs: median(cur.map((g) => g.fontSize)) });
      cur = [];
    };
    for (const g of sorted) {
      const p = perpOf(g, dx, dy);
      if (cur.length && Math.abs(p - curPerp) > Math.max(0.5, 0.3 * Math.min(g.fontSize, cur[0].fontSize))) flush();
      if (!cur.length) curPerp = p;
      cur.push(g);
    }
    flush();
  }
  // 3. Sort each baseline along the direction and split at column gutters.
  const lines: { glyphs: Glyph[]; dx: number; dy: number; perp: number; fs: number }[] = [];
  for (const rl of rawLines) {
    const gs = rl.glyphs.slice().sort((p, q) => along(p, rl.dx, rl.dy) - along(q, rl.dx, rl.dy) || p.index - q.index);
    let cur: Glyph[] = [];
    let lastInkEnd = -Infinity;
    for (const g of gs) {
      const s = along(g, rl.dx, rl.dy);
      const fs = g.fontSize;
      if (cur.length && !isSpace(g.text)) {
        const gap = s - lastInkEnd;
        if (gap > 1.2 * fs) {
          lines.push({ ...rl, glyphs: cur, fs: median(cur.map((x) => x.fontSize)) });
          cur = [];
          lastInkEnd = -Infinity;
        }
      }
      cur.push(g);
      if (!isSpace(g.text)) lastInkEnd = Math.max(lastInkEnd, s + Math.max(g.width, 0));
    }
    if (cur.length) lines.push({ ...rl, glyphs: cur, fs: median(cur.map((x) => x.fontSize)) });
  }
  // 4. Reading order: content-stream order of each line's first glyph.
  lines.sort((p, q) => Math.min(...p.glyphs.map((g) => g.index)) - Math.min(...q.glyphs.map((g) => g.index)));

  let text = '';
  const charGlyph: number[] = [];
  const out: Line[] = [];
  lines.forEach((ln, li) => {
    if (li > 0) {
      text += '\n';
      charGlyph.push(-1);
    }
    const charStart = text.length;
    let prev: Glyph | undefined;
    const kept: number[] = [];
    for (const g of ln.glyphs) {
      const s = along(g, ln.dx, ln.dy);
      if (prev) {
        const ps = along(prev, ln.dx, ln.dy);
        // Duplicate glyph drawn on top (fake bold / shadow): fold into the first.
        if (g.text === prev.text && g.text !== '' && Math.abs(s - ps) < 0.12 * g.fontSize) {
          shadowOf[g.index] = shadowOf[prev.index] >= 0 ? shadowOf[prev.index] : prev.index;
          glyphLine[g.index] = li;
          kept.push(g.index);
          continue;
        }
        const gap = s - (ps + prev.width);
        if (!isSpace(prev.text) && !isSpace(g.text) && gap > 0.2 * Math.min(g.fontSize, prev.fontSize)) {
          text += ' ';
          charGlyph.push(-1);
        }
      }
      const t = normaliseGlyphText(g.text);
      for (let k = 0; k < t.length; k++) {
        text += t[k];
        charGlyph.push(g.index);
      }
      glyphLine[g.index] = li;
      kept.push(g.index);
      prev = g;
    }
    const starts = ln.glyphs.map((g) => along(g, ln.dx, ln.dy));
    const ends = ln.glyphs.map((g) => along(g, ln.dx, ln.dy) + Math.max(0, g.width));
    out.push({
      index: li,
      glyphs: kept,
      dx: ln.dx,
      dy: ln.dy,
      perp: ln.perp,
      start: Math.min(...starts),
      end: Math.max(...ends),
      fontSize: ln.fs,
      charStart,
      charEnd: text.length,
    });
  });
  return { text, charGlyph: Int32Array.from(charGlyph), lines: out, glyphLine, shadowOf };
}

function median(v: number[]): number {
  if (!v.length) return 0;
  const s = v.slice().sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** Word boundaries (char offsets) around a char offset in the page text. */
export function wordAt(pt: PageText, offset: number): [number, number] {
  const isWord = (c: string) => /[\p{L}\p{N}\p{M}_'’\-@.&]/u.test(c);
  let s = offset, e = offset;
  if (!isWord(pt.text[offset] ?? '')) return [offset, offset + 1];
  while (s > 0 && isWord(pt.text[s - 1]) && pt.text[s - 1] !== '\n') s--;
  while (e < pt.text.length && isWord(pt.text[e])) e++;
  // Trim trailing punctuation that is not part of the word.
  while (e > s + 1 && /[.,;:'’-]/.test(pt.text[e - 1])) e--;
  while (s < e - 1 && /['’-]/.test(pt.text[s])) s++;
  return [s, e];
}
