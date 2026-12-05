/**
 * Turns replacement text into drawable segments: runs of characters in the
 * original font where it has the glyphs, and per-character fill-ins from the
 * closest bundled face (scaled to the original x-height / cap height) where it
 * does not.
 */
import { matchFace, type CatalogFace } from '../fonts/catalog';
import type { FallbackFont, FallbackFonts } from '../fonts/fallback';
import type { TextFont } from '../fonts/pdffont';

export interface SegGlyph {
  ch: string;
  /** Code in the segment's font, or -1 for a space emulated by kerning. */
  code: number;
  /** w0 (em) */
  w: number;
  /** Kerning to apply after this glyph, em of the segment size (negative tightens). */
  kernAfter: number;
  wordSpace: boolean;
}

export interface Segment {
  kind: 'orig' | 'fallback';
  font: TextFont;
  fallback?: FallbackFont;
  /** Size relative to the original Tf size before fit scaling (x/cap-height match). */
  sizeRatio: number;
  glyphs: SegGlyph[];
}

export interface BuiltText {
  segments: Segment[];
  missing: string[];
  face?: CatalogFace;
  faceReason?: 'name' | 'metrics';
}

export interface StyleParams {
  size: number;
  Tc: number;
  Tw: number;
  Th: number;
}

const isUpperish = (ch: string) => /[\p{Lu}\p{Lt}\p{N}]/u.test(ch) || /[!?&%$#@0-9()[\]{}/\\|]/.test(ch);
const isLower = (ch: string) => /\p{Ll}/u.test(ch);

export async function buildSegments(
  text: string,
  orig: TextFont,
  fallbacks: FallbackFonts,
  opts: { forceFace?: CatalogFace; allowOriginal?: boolean } = {},
): Promise<BuiltText> {
  const allowOrig = opts.allowOriginal !== false;
  const chars = Array.from(text);
  const segments: Segment[] = [];
  const missing: string[] = [];
  let face: CatalogFace | undefined = opts.forceFace;
  let faceReason: BuiltText['faceReason'] = opts.forceFace ? 'metrics' : undefined;
  const origSpace = allowOrig ? orig.encode(' ') : undefined;
  const om = orig.metrics;

  const push = (seg: Omit<Segment, 'glyphs'>, g: SegGlyph) => {
    const last = segments[segments.length - 1];
    if (last && last.kind === seg.kind && last.font === seg.font && Math.abs(last.sizeRatio - seg.sizeRatio) < 1e-6) {
      last.glyphs.push(g);
    } else segments.push({ ...seg, glyphs: [g] });
  };

  for (const ch of chars) {
    const code = allowOrig ? orig.encode(ch) : undefined;
    if (code !== undefined) {
      push({ kind: 'orig', font: orig, sizeRatio: 1 }, { ch, code, w: orig.widthOf(code), kernAfter: 0, wordSpace: orig.isWordSpace(code) });
      continue;
    }
    if (/\s/.test(ch)) {
      // Space the original font cannot draw: advance by a space width instead.
      const prev = segments[segments.length - 1];
      const spaceW = origSpace !== undefined ? orig.widthOf(origSpace) : estimateSpace(om.avgWidth);
      const host = prev ?? { kind: 'orig' as const, font: orig, sizeRatio: 1 };
      push(host, { ch, code: -1, w: spaceW / host.sizeRatio, kernAfter: 0, wordSpace: false });
      continue;
    }
    if (!face) {
      const m = matchFace(orig.baseFont, om);
      face = m.face;
      faceReason = m.reason;
    }
    const fb = await fallbacks.fontFor(face, ch);
    if (!fb) {
      missing.push(ch);
      continue;
    }
    const fcode = fb.encode(ch);
    if (fcode === undefined) {
      missing.push(ch);
      continue;
    }
    // Match the original's x-height for lowercase, cap height for capitals/figures.
    let ratio: number;
    if (isLower(ch)) ratio = om.xHeight / fb.metrics.xHeight;
    else if (isUpperish(ch)) ratio = om.capHeight / fb.metrics.capHeight;
    else ratio = (om.xHeight / fb.metrics.xHeight + om.capHeight / fb.metrics.capHeight) / 2;
    if (!Number.isFinite(ratio) || ratio <= 0.3 || ratio > 3) ratio = 1;
    ratio = Math.round(ratio * 1000) / 1000;
    push({ kind: 'fallback', font: fb, fallback: fb, sizeRatio: ratio }, { ch, code: fcode, w: fb.widthOf(fcode), kernAfter: 0, wordSpace: false });
  }

  // Kerning inside fallback runs (the original font's own pairs are kept by the diff trimming).
  for (const seg of segments) {
    if (seg.kind !== 'fallback' || !seg.fallback) continue;
    for (let i = 0; i + 1 < seg.glyphs.length; i++) {
      seg.glyphs[i].kernAfter = seg.fallback.kern(seg.glyphs[i].ch, seg.glyphs[i + 1].ch);
    }
  }
  return { segments, missing, face, faceReason };
}

function estimateSpace(avg: number): number {
  return Math.max(0.2, Math.min(0.35, avg * 0.55));
}

/** Pen advance (text space, includes Th) of the segments at size scale k with extra tracking per glyph gap. */
export function measure(built: BuiltText, st: StyleParams, k: number, tracking: number): { total: number; glyphPart: number; fixedPart: number; glyphs: number } {
  let glyphPart = 0;
  let fixedPart = 0;
  let n = 0;
  for (const seg of built.segments) {
    const sz = st.size * seg.sizeRatio;
    for (const g of seg.glyphs) {
      glyphPart += (g.w + g.kernAfter) * sz * st.Th;
      if (g.code >= 0) fixedPart += (st.Tc + (g.wordSpace ? st.Tw : 0)) * st.Th;
      n++;
    }
  }
  const gaps = Math.max(0, n - 1);
  fixedPart += tracking * gaps * st.Th;
  return { total: glyphPart * k + fixedPart, glyphPart, fixedPart, glyphs: n };
}
