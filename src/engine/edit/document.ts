/**
 * EditableDocument: one pdf-lib document plus everything needed to read its
 * text and apply replacements that are indistinguishable from the original.
 */
import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream, type PDFPage } from 'pdf-lib';
import { defaultFace, faceFile, matchFace, type CatalogFace } from '../fonts/catalog';
import { FallbackFonts, type FallbackFont } from '../fonts/fallback';
import { PdfFont, type TextFont } from '../fonts/pdffont';
import { fmtNum, latin1 } from '../pdf/lexer';
import { getDict, refKey } from '../pdf/objects';
import { formReferenceCounts, FontRegistry, interpretPage, pageContentBytes, type PageContent } from '../model/interpreter';
import { along, buildPageText, perpOf, type Line, type PageText } from '../model/layout';
import { invert, mul, type Glyph, type Matrix, type RGB, type ShowOp } from '../model/types';
import { patchToUnicode, patchWidths } from './patch';
import { buildSegments, measure, type BuiltText } from './segments';
import { fillColorOps, fontCmd, OpWriter } from './writer';

export interface ReplaceRequest {
  /** Char offsets into the page text as it is now. */
  start: number;
  end: number;
  text: string;
  /** Colours sampled from the rendered page around/inside the run (for cover modes). */
  sample?: {
    bg: RGB;
    ink?: RGB;
    /** Type measured from the pixels of a scanned word (user units). */
    type?: { serif: boolean; bold: boolean; xHeight?: number; capHeight?: number };
  };
  /** Trim the unchanged prefix/suffix so untouched glyphs keep their exact bytes. Default true. */
  minimalDiff?: boolean;
}

export type FitKind = 'exact' | 'shifted' | 'condensed' | 'scaled' | 'overflow';

export interface RunStyle {
  fontName: string;
  family: string;
  fontSize: number;
  tfSize: number;
  color: RGB;
  colorSpace: string;
  Tc: number;
  Tw: number;
  Th: number;
  Ts: number;
  Tr: number;
  baseline: [number, number];
  direction: [number, number];
  subset: boolean;
  /** Closest bundled face (file name under vendor/fonts), for on-screen previews of the run. */
  previewFace: string;
  weight: number;
  italic: boolean;
}

export interface ReplaceResult {
  mode: 'rewrite' | 'cover' | 'noop';
  fit: FitKind;
  /** Characters drawn with a bundled replacement face. */
  fallbackChars: string;
  fallbackFace?: string;
  faceReason?: 'name' | 'metrics';
  missing: string[];
  scale: number;
  tracking: number;
  style?: RunStyle;
  warning?: string;
  /** Why the cover path was used. */
  coverReason?: string;
}

export interface PageState {
  content: PageContent;
  text: PageText;
}

const EPS = 1e-6;
const OVERLAY_MARK = '%ERRATUM-OVERLAY';

export class EditableDocument {
  readonly fonts: FontRegistry;
  readonly fallbacks: FallbackFonts;
  private readonly cache = new Map<number, PageState>();
  private readonly cacheOrder: number[] = [];
  private formCounts?: Map<string, number>;
  /** Pages that used the cover + redraw fallback, with the reason. */
  readonly fallbackPages = new Map<number, string>();

  private constructor(readonly doc: PDFDocument) {
    this.fonts = new FontRegistry(doc.context);
    this.fallbacks = new FallbackFonts(doc, (f: FallbackFont) => this.fonts.register(f.key, f));
  }

  static async load(bytes: Uint8Array): Promise<EditableDocument> {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: false });
    return new EditableDocument(doc);
  }

  static fromDocument(doc: PDFDocument): EditableDocument {
    return new EditableDocument(doc);
  }

  get pageCount(): number {
    return this.doc.getPageCount();
  }

  page(i: number): PDFPage {
    return this.doc.getPage(i);
  }

  state(i: number): PageState {
    const hit = this.cache.get(i);
    if (hit) return hit;
    const content = interpretPage(this.doc.context, this.page(i), this.fonts);
    const visible = excludeCovered(content);
    const text = buildPageText(visible);
    const st = { content, text };
    this.cache.set(i, st);
    this.cacheOrder.push(i);
    if (this.cacheOrder.length > 24) {
      const old = this.cacheOrder.shift() as number;
      if (old !== i) this.cache.delete(old);
    }
    return st;
  }

  invalidate(i: number): void {
    this.cache.delete(i);
    const k = this.cacheOrder.indexOf(i);
    if (k >= 0) this.cacheOrder.splice(k, 1);
  }

  private formCount(key: string): number {
    this.formCounts ??= formReferenceCounts(this.doc.context, this.doc.getPages());
    return this.formCounts.get(key) ?? 0;
  }

  /** Captured style of a glyph run. */
  styleOf(g: Glyph): RunStyle {
    return {
      fontName: g.font.baseFont,
      family: g.font.family,
      fontSize: g.fontSize,
      tfSize: g.size,
      color: g.fill.rgb,
      colorSpace: g.fill.space === 'named' ? g.fill.csName ?? 'named' : g.fill.space,
      Tc: g.Tc,
      Tw: g.Tw,
      Th: g.Th,
      Ts: g.Ts,
      Tr: g.Tr,
      baseline: [g.x, g.y],
      direction: [g.dx, g.dy],
      subset: g.font.isSubset,
      ...previewFaceOf(g),
    };
  }

  /* ------------------------------------------------------------------ */
  /* Replace                                                             */
  /* ------------------------------------------------------------------ */

  async replace(pageIndex: number, req: ReplaceRequest): Promise<ReplaceResult> {
    let st = this.state(pageIndex);
    let { start, end } = req;
    let text = req.text;
    const pt = st.text;
    if (start < 0 || end > pt.text.length || start > end) throw new Error('Replacement range is outside the page text.');

    // Cover-mode runs cannot shift the glyphs left behind, so they are replaced whole.
    const coverish = this.needsCover(st, start, end);
    // 1. Minimal diff: keep unchanged leading/trailing glyphs byte-for-byte.
    if (req.minimalDiff !== false && !coverish) {
      const old = pt.text.slice(start, end);
      let p = 0;
      while (p < old.length && p < text.length && old[p] === text[p]) p++;
      while (p > 0 && pt.charGlyph[start + p] >= 0 && pt.charGlyph[start + p] === pt.charGlyph[start + p - 1]) p--;
      let q = 0;
      while (q < old.length - p && q < text.length - p && old[old.length - 1 - q] === text[text.length - 1 - q]) q++;
      while (q > 0 && pt.charGlyph[end - q - 1] >= 0 && pt.charGlyph[end - q - 1] === pt.charGlyph[end - q]) q--;
      start += p;
      end -= q;
      text = text.slice(p, text.length - q);
      if (start === end && text === '') return { mode: 'noop', fit: 'exact', fallbackChars: '', missing: [], scale: 1, tracking: 0 };
    }
    // Need at least one real glyph as an anchor.
    const hasGlyph = (s: number, e: number) => {
      for (let i = s; i < e; i++) if (pt.charGlyph[i] >= 0) return true;
      return false;
    };
    let guard = 0;
    while (!hasGlyph(start, end) && guard++ < 4) {
      const line = pt.lines.find((l) => start >= l.charStart && start <= l.charEnd);
      if (!line) break;
      if (start > line.charStart) {
        text = pt.text[start - 1] + text;
        start--;
      } else if (end < line.charEnd) {
        text = text + pt.text[end];
        end++;
      } else break;
    }
    if (!hasGlyph(start, end)) throw new Error('Nothing editable at that position.');

    // 2. The glyphs being replaced.
    const set = new Set<number>();
    for (let i = start; i < end; i++) {
      const g = pt.charGlyph[i];
      if (g >= 0) set.add(g);
    }
    for (const g of [...set]) for (let s = 0; s < pt.shadowOf.length; s++) if (pt.shadowOf[s] === g) set.add(s);
    // Include every glyph of a multi-char glyph (ligature) already covered.
    const glyphs = st.content.glyphs;
    const lineIdx = pt.glyphLine[[...set][0]];
    const line = pt.lines[lineIdx];
    const removed = [...set].map((i) => glyphs[i]).sort((a, b) => along(a, line.dx, line.dy) - along(b, line.dx, line.dy));
    const first = removed[0];
    if (first.vertical) throw new Error('Vertical text cannot be edited yet.');

    // 3. Mode.
    const streams = new Set(removed.map((g) => g.stream));
    let coverReason: string | undefined;
    if (streams.size > 1) coverReason = 'The text is split across several content streams.';
    else if (removed.every((g) => g.Tr === 3 || g.Tr === 7)) coverReason = 'Invisible text layer (scanned page).';
    else if (removed.some((g) => !st.content.showOps[g.op].fontRes)) coverReason = 'Font set through a graphics state.';
    else if (first.inForm) {
      const info = st.content.streams[first.stream];
      const key = info.formKey ?? '';
      const used = st.content.formUse.get(key) ?? 0;
      const docUse = this.formCount(key);
      if (used === 1 && docUse <= 1) {
        // Only painted here: rewrite in place.
      } else if (used === 1 && st.content.formNames.has(key)) {
        // Shared with other pages: give this page its own copy, then rewrite it.
        this.cloneFormForPage(pageIndex, key, st.content.formNames.get(key) as string);
        this.invalidate(pageIndex);
        st = this.state(pageIndex);
      } else coverReason = 'The text sits in a graphic repeated on this page.';
    }

    const style = this.styleOf(first);
    if (coverReason) {
      const r = await this.applyCover(pageIndex, st, removed, line, text, req, coverReason);
      this.fallbackPages.set(pageIndex, coverReason);
      return { ...r, style, coverReason };
    }
    const r = await this.applyRewrite(pageIndex, st, removed, line, text);
    return { ...r, style };
  }

  /** Whether replacing this range would use cover + redraw (and so needs sampled colours). */
  coverNeeded(pageIndex: number, start: number, end: number): boolean {
    return this.needsCover(this.state(pageIndex), start, end);
  }

  /** Quick check: would this range be edited by cover + redraw rather than rewriting? */
  private needsCover(st: PageState, start: number, end: number): boolean {
    const gs: Glyph[] = [];
    for (let i = start; i < end; i++) {
      const gi = st.text.charGlyph[i];
      if (gi >= 0) gs.push(st.content.glyphs[gi]);
    }
    if (!gs.length) return false;
    if (new Set(gs.map((g) => g.stream)).size > 1) return true;
    if (gs.every((g) => g.Tr === 3 || g.Tr === 7)) return true;
    if (gs.some((g) => !st.content.showOps[g.op].fontRes)) return true;
    const first = gs[0];
    if (!first.inForm) return false;
    const key = st.content.streams[first.stream].formKey ?? '';
    const used = st.content.formUse.get(key) ?? 0;
    return !(used === 1 && (this.formCount(key) <= 1 || st.content.formNames.has(key)));
  }

  /* ------------------------------------------------------------------ */

  private cloneFormForPage(pageIndex: number, key: string, name: string): void {
    const ctx = this.doc.context;
    const [num, gen] = key.split('_').map(Number);
    const ref = PDFRef.of(num, gen);
    const src = ctx.lookup(ref);
    if (!(src instanceof PDFStream)) return;
    const copy = src instanceof PDFRawStream ? PDFRawStream.of(src.dict.clone(ctx), src.contents) : src.clone(ctx);
    const newRef = ctx.register(copy);
    // Page-own Resources and XObject dict.
    const node = this.page(pageIndex).node;
    const res = node.Resources();
    const ownRes = res ? res.clone(ctx) : ctx.obj({});
    const xo = getDict(ctx, ownRes, 'XObject');
    const ownXo = xo ? xo.clone(ctx) : ctx.obj({});
    ownXo.set(PDFName.of(name), newRef);
    ownRes.set(PDFName.of('XObject'), ownXo);
    node.set(PDFName.of('Resources'), ownRes);
    this.formCounts = undefined;
  }

  /** Resources dict for a stream (page or form), made page-local if inherited. */
  private resourcesFor(pageIndex: number, st: PageContent, stream: number): PDFDict {
    const ctx = this.doc.context;
    const info = st.streams[stream];
    if (info.kind === 'form' && info.formKey) {
      const [num, gen] = info.formKey.split('_').map(Number);
      const s = ctx.lookup(PDFRef.of(num, gen));
      if (s instanceof PDFStream) {
        let res = getDict(ctx, s.dict, 'Resources');
        if (!res) {
          res = ctx.obj({});
          s.dict.set(PDFName.of('Resources'), res);
        }
        return res;
      }
    }
    const node = this.page(pageIndex).node;
    const own = node.get(PDFName.of('Resources'));
    let res = own ? this.doc.context.lookup(own) : undefined;
    if (!(res instanceof PDFDict)) {
      // Inherited (or missing): give the page its own copy.
      const inherited = node.Resources();
      res = inherited ? inherited.clone(this.doc.context) : this.doc.context.obj({});
      node.set(PDFName.of('Resources'), res);
    }
    return res as PDFDict;
  }

  private addFontResource(res: PDFDict, ref: PDFRef, wanted: string): string {
    const ctx = this.doc.context;
    let fd = getDict(ctx, res, 'Font');
    if (!fd) {
      fd = ctx.obj({});
      res.set(PDFName.of('Font'), fd);
    }
    for (const [k, v] of fd.entries()) if (v instanceof PDFRef && v === ref) return k.decodeText();
    for (const [k, v] of fd.entries()) if (refKey(v) === refKey(ref)) return k.decodeText();
    let name = wanted;
    let n = 1;
    while (fd.get(PDFName.of(name))) name = `${wanted}${n++}`;
    fd.set(PDFName.of(name), ref);
    return name;
  }

  private writeStream(pageIndex: number, st: PageContent, stream: number, bytes: Uint8Array): void {
    const ctx = this.doc.context;
    const info = st.streams[stream];
    const s = ctx.flateStream(bytes);
    if (info.kind === 'form' && info.formKey) {
      const [num, gen] = info.formKey.split('_').map(Number);
      const ref = PDFRef.of(num, gen);
      const old = ctx.lookup(ref);
      if (old instanceof PDFStream) {
        for (const [k, v] of old.dict.entries()) {
          const key = k.decodeText();
          if (key === 'Length' || key === 'Filter' || key === 'DecodeParms') continue;
          s.dict.set(k, v);
        }
        ctx.assign(ref, s);
      }
    } else {
      this.page(pageIndex).node.set(PDFName.of('Contents'), ctx.register(s));
    }
    this.invalidate(pageIndex);
  }

  /** Prepares the original font: patches widths for codes the new text needs. */
  private prepareOriginal(font: TextFont, text: string): TextFont {
    if (!(font instanceof PdfFont)) return font;
    const codes: number[] = [];
    for (const ch of text) {
      const c = font.encode(ch);
      if (c !== undefined) codes.push(c);
    }
    if (patchWidths(this.doc.context, font, codes)) {
      const fresh = new PdfFont(this.doc.context, font.dict, font.key);
      this.fonts.register(font.key, fresh);
      return fresh;
    }
    return font;
  }

  /* ---------------------------- fit ---------------------------------- */

  private lineLimits(st: PageState, line: Line, movableStream: number | null, removed: Set<number>, matchStart: number) {
    const glyphs = st.content.glyphs;
    const { dx, dy } = line;
    const fs = line.fontSize;
    // Page extent along the baseline, and a symmetric right margin.
    const [x0, y0, x1, y1] = st.content.geometry.view;
    const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => x * dx + y * dy);
    const viewStart = Math.min(...corners), viewEnd = Math.max(...corners);
    let minStart = Infinity;
    for (const l of st.text.lines) if (Math.abs(l.dx - dx) < 1e-3 && Math.abs(l.dy - dy) < 1e-3) minStart = Math.min(minStart, l.start);
    const leftMargin = Number.isFinite(minStart) ? Math.max(0, minStart - viewStart) : 36;
    let limit = viewEnd - Math.max(leftMargin, fs * 0.5);
    // Text from other lines in the same band (e.g. the next column).
    const lo = line.perp + glyphs[line.glyphs[0]].descent;
    const hi = line.perp + glyphs[line.glyphs[0]].ascent;
    for (const l of st.text.lines) {
      if (l === line || Math.abs(l.dx - dx) > 1e-3 || Math.abs(l.dy - dy) > 1e-3) continue;
      const g0 = glyphs[l.glyphs[0]];
      const llo = l.perp + g0.descent, lhi = l.perp + g0.ascent;
      if (lhi <= lo || llo >= hi) continue;
      if (l.start > matchStart) limit = Math.min(limit, l.start - 0.6 * fs);
    }
    // Glyphs after the match on this line.
    let movableEnd = -Infinity;
    let immovable = Infinity;
    let nextStart = Infinity;
    for (const gi of line.glyphs) {
      if (removed.has(gi)) continue;
      const g = glyphs[gi];
      const a = along(g, dx, dy);
      if (a <= matchStart + EPS) continue;
      if (/\S/.test(g.text)) nextStart = Math.min(nextStart, a);
      if (movableStream !== null && g.stream === movableStream) movableEnd = Math.max(movableEnd, a + Math.max(0, g.width));
      else immovable = Math.min(immovable, a);
    }
    return { limit, movableEnd, immovable, nextStart, fs };
  }

  private fit(
    built: BuiltText,
    st0: { size: number; Tc: number; Tw: number; Th: number },
    xScale: number,
    oldAdvanceUser: number,
    freeUser: number,
  ): { k: number; tracking: number; S: number; fit: FitKind; aNew: number } {
    const base = measure(built, st0, 1, 0);
    const aNew = base.total * xScale;
    const S = aNew - oldAdvanceUser;
    if (S <= freeUser + 1e-3) {
      return { k: 1, tracking: 0, S, fit: Math.abs(S) < 1e-3 ? 'exact' : 'shifted', aNew: base.total };
    }
    const gaps = Math.max(0, base.glyphs - 1);
    const maxTrack = 0.035 * st0.size; // text space per gap
    const need = (S - freeUser) / xScale / st0.Th; // text-space units to remove
    if (gaps > 0 && need <= maxTrack * gaps) {
      const tracking = -need / gaps;
      const m = measure(built, st0, 1, tracking);
      return { k: 1, tracking, S: m.total * xScale - oldAdvanceUser, fit: 'condensed', aNew: m.total };
    }
    const tracking = gaps > 0 ? -maxTrack : 0;
    const m = measure(built, st0, 1, tracking);
    const target = (oldAdvanceUser + freeUser) / xScale;
    let k = m.glyphPart > 0 ? (target - m.fixedPart) / m.glyphPart : 1;
    let fit: FitKind = 'scaled';
    if (k < 0.92) {
      k = 0.92;
      fit = 'overflow';
    }
    k = Math.min(1, Math.round(k * 10000) / 10000);
    const mk = measure(built, st0, k, tracking);
    return { k, tracking, S: mk.total * xScale - oldAdvanceUser, fit, aNew: mk.total };
  }

  /* ---------------------------- emit -------------------------------- */

  /** Writes the new text into an OpWriter at the current pen position. */
  private emitInsertion(
    w: OpWriter,
    built: BuiltText,
    origRes: string,
    origSize: number,
    k: number,
    tracking: number,
    fbRes: Map<TextFont, string>,
  ): void {
    let curRes = origRes;
    let curSize = origSize;
    const total = built.segments.reduce((s, x) => s + x.glyphs.length, 0);
    let n = 0;
    for (const seg of built.segments) {
      const res = seg.kind === 'orig' ? origRes : (fbRes.get(seg.font) as string);
      const size = origSize * seg.sizeRatio * k;
      if (res !== curRes || Math.abs(size - curSize) > EPS) {
        w.raw(fontCmd(res, size));
        curRes = res;
        curSize = size;
      }
      const hex = seg.kind === 'fallback' || seg.font.codeBytes(0).length > 1;
      for (const g of seg.glyphs) {
        n++;
        if (g.code < 0) w.num(-g.w * 1000);
        else w.glyph(seg.font.codeBytes(g.code), hex);
        let kern = -g.kernAfter * 1000;
        if (n < total && tracking) kern += (-tracking * 1000) / size;
        if (kern) w.num(kern);
      }
    }
    if (curRes !== origRes || Math.abs(curSize - origSize) > EPS) w.raw(fontCmd(origRes, origSize));
  }

  private async registerFallbacks(pageIndex: number, st: PageContent, stream: number, built: BuiltText): Promise<Map<TextFont, string>> {
    const map = new Map<TextFont, string>();
    const res = this.resourcesFor(pageIndex, st, stream);
    for (const seg of built.segments) {
      if (seg.kind !== 'fallback' || !seg.fallback || map.has(seg.font)) continue;
      map.set(seg.font, this.addFontResource(res, seg.fallback.pdfFont.ref, 'ErrF'));
    }
    return map;
  }

  private recordToUnicode(font: TextFont, built: BuiltText): void {
    if (!(font instanceof PdfFont)) return;
    const add = new Map<number, string>();
    for (const seg of built.segments) {
      if (seg.kind !== 'orig') continue;
      for (const g of seg.glyphs) if (g.code >= 0 && font.needsToUnicode(g.code, g.ch)) add.set(g.code, g.ch);
    }
    if (patchToUnicode(this.doc.context, font, add)) this.fonts.register(font.key, new PdfFont(this.doc.context, font.dict, font.key));
  }

  private async embedFallbacks(built: BuiltText): Promise<void> {
    for (const seg of built.segments) if (seg.fallback) await seg.fallback.pdfFont.embed();
  }

  /* -------------------------- rewrite mode --------------------------- */

  private async applyRewrite(pageIndex: number, state: PageState, removedGlyphs: Glyph[], line: Line, text: string): Promise<Omit<ReplaceResult, 'style'>> {
    const st = state.content;
    const first = removedGlyphs[0];
    const insertOp = st.showOps[first.op];
    const orig = this.prepareOriginal(insertOp.font, text);
    const built = await buildSegments(text, orig, this.fallbacks);
    const removed = new Set(removedGlyphs.map((g) => g.index));
    const { dx, dy } = line;
    const matchStart = along(first, dx, dy);
    let matchEnd = matchStart;
    for (const g of removedGlyphs) matchEnd = Math.max(matchEnd, along(g, dx, dy) + g.advance);
    const oldAdvance = matchEnd - matchStart;
    const lim = this.lineLimits(state, line, first.stream, removed, matchStart);
    const restEnd = Number.isFinite(lim.movableEnd) ? lim.movableEnd : matchEnd;
    let free = Math.min(lim.limit, lim.immovable - 0.15 * lim.fs) - restEnd;
    if (Number.isFinite(lim.immovable)) {
      // Movable text between the match and the first immovable glyph also shifts.
      free = Math.min(free, lim.immovable - 0.15 * lim.fs - restEnd);
    }
    free = Math.max(free, 0);
    const userM = mul(insertOp.tmStart, insertOp.ctm);
    const xScale = Math.hypot(userM[0], userM[1]) || 1;
    const style = { size: insertOp.size, Tc: insertOp.Tc, Tw: insertOp.Tw, Th: insertOp.Th };
    const fit = this.fit(built, style, xScale, oldAdvance, free);
    const fbRes = await this.registerFallbacks(pageIndex, st, first.stream, built);

    // Classify every glyph: L(eft, unchanged), A(fter, shifted by S), R(emoved).
    const lineSet = new Set(line.glyphs);
    const cls = (g: Glyph): 'L' | 'A' | 'R' => {
      if (removed.has(g.index)) return 'R';
      if (lineSet.has(g.index) && along(g, dx, dy) > matchStart + EPS) return 'A';
      return 'L';
    };

    const edits: { start: number; end: number; text: string }[] = [];
    let prevEnd = 0;
    const ops = st.ops[first.stream];
    for (const op of st.showOps) {
      if (op.stream !== first.stream) continue;
      const inherited = op.continued ? prevEnd : 0;
      const r = this.rewriteOp(op, st.glyphs, cls, inherited, fit.S, first.index, (w) => {
        this.emitInsertion(w, built, insertOp.fontRes, insertOp.size, fit.k, fit.tracking, fbRes);
      }, fit.aNew);
      prevEnd = r.endShift;
      if (r.text !== null) {
        const o = ops[op.opIndex];
        edits.push({ start: o.start, end: o.end, text: r.text });
      }
    }
    const bytes = splice(st.streams[first.stream].bytes, edits);
    this.recordToUnicode(orig, built);
    await this.embedFallbacks(built);
    this.writeStream(pageIndex, st, first.stream, bytes);
    const fallbackChars = built.segments.filter((s) => s.kind === 'fallback').flatMap((s) => s.glyphs.map((g) => g.ch)).join('');
    return {
      mode: 'rewrite',
      fit: fit.fit,
      fallbackChars,
      fallbackFace: fallbackChars ? built.face?.postscript : undefined,
      faceReason: fallbackChars ? built.faceReason : undefined,
      missing: built.missing,
      scale: fit.k,
      tracking: fit.tracking,
      warning: warningFor(fit.fit, built.missing),
    };
  }

  private rewriteOp(
    op: ShowOp,
    glyphs: Glyph[],
    cls: (g: Glyph) => 'L' | 'A' | 'R',
    inherited: number,
    Suser: number,
    insertAt: number,
    insert: (w: OpWriter) => void,
    aNew: number,
  ): { text: string | null; endShift: number } {
    const Tfs = op.size || 1;
    const Th = op.Th || 1;
    const userM = mul(op.tmStart, op.ctm);
    const xs = Math.hypot(userM[0], userM[1]) || 1;
    const S = Suser / xs;
    let cs = inherited;
    let changed = false;
    const preferHex = op.font.codeBytes(0).length > 1;
    const w = new OpWriter(preferHex);
    const shiftTo = (target: number) => {
      const d = target - cs;
      if (Math.abs(d) > 1e-7) {
        w.num((-d * 1000) / (Tfs * Th));
        cs = target;
        changed = true;
      }
    };
    let gi = op.firstGlyph;
    const endG = op.firstGlyph + op.glyphCount;
    op.items.forEach((item, idx) => {
      if (item.k === 'n') {
        w.num(item.v);
        return;
      }
      while (gi < endG && glyphs[gi].item === idx) {
        const g = glyphs[gi++];
        const c = cls(g);
        if (c === 'R') {
          changed = true;
          if (g.index === insertAt) {
            shiftTo(0);
            insert(w);
            cs += aNew;
          }
          const ws = g.font.isWordSpace(g.code) ? op.Tw : 0;
          cs -= (g.font.widthOf(g.code) * Tfs + op.Tc + ws) * Th;
        } else {
          shiftTo(c === 'A' ? S : 0);
          w.glyph(item.bytes.subarray(g.byteOff, g.byteOff + g.byteLen), item.hex);
        }
      }
    });
    if (!changed) return { text: null, endShift: cs };
    let prefix = '';
    if (op.op === "'") prefix = 'T*\n';
    else if (op.op === '"') prefix = `${fmtNum(op.Tw)} Tw ${fmtNum(op.Tc)} Tc T*\n`;
    const body = w.text();
    return { text: prefix + (body || '[] TJ'), endShift: cs };
  }

  /* --------------------------- cover mode ---------------------------- */

  private async applyCover(
    pageIndex: number,
    state: PageState,
    removedGlyphs: Glyph[],
    line: Line,
    text: string,
    req: ReplaceRequest,
    _reason: string,
  ): Promise<Omit<ReplaceResult, 'style'>> {
    const st = state.content;
    const first = removedGlyphs[0];
    const { dx, dy } = line;
    const invisible = removedGlyphs.every((g) => g.Tr === 3 || g.Tr === 7);
    const matchStart = along(first, dx, dy);
    let inkEnd = matchStart;
    for (const g of removedGlyphs) inkEnd = Math.max(inkEnd, along(g, dx, dy) + Math.max(g.width, g.advance));
    const fs = first.fontSize;

    // Font for the visible text: original (made page-level) or a bundled face.
    let orig: TextFont = first.font;
    let face: CatalogFace | undefined;
    const allowOriginal = !invisible;
    let drawSize = first.size;
    if (invisible) {
      const t = req.sample?.type;
      face = defaultFace(t?.serif ?? false, t?.bold ?? false);
      // Size the face so its x-height (or cap height) matches the scanned letters.
      if (t?.xHeight && t.xHeight > 0.5) drawSize = t.xHeight / face.xHeight;
      else if (t?.capHeight && t.capHeight > 0.5) drawSize = t.capHeight / face.capHeight;
      if (!(drawSize > 1 && drawSize < 400)) drawSize = first.size;
    }
    if (allowOriginal) orig = this.prepareOriginal(orig, text);
    const built = await buildSegments(text, orig, this.fallbacks, { forceFace: face, allowOriginal });

    // Space available: up to the next word (keep 40% of the gap), or the line limit.
    const removedSet = new Set(removedGlyphs.map((g) => g.index));
    const lim = this.lineLimits(state, line, null, removedSet, matchStart);
    const oldAdvance = inkEnd - matchStart;
    const free = Number.isFinite(lim.nextStart) ? Math.max(0, (lim.nextStart - inkEnd) * 0.6) : Math.max(0, lim.limit - inkEnd);
    // Text-space frame of the first glyph.
    const tmCtm: Matrix = mul(invert([first.size * first.Th, 0, 0, first.size, 0, first.Ts]), first.trm);
    const xScale = Math.hypot(tmCtm[0], tmCtm[1]) || 1;
    const styleP = invisible
      ? { size: drawSize, Tc: 0, Tw: 0, Th: 1 }
      : { size: first.size, Tc: first.Tc, Tw: first.Tw, Th: first.Th };
    const fit = this.fit(built, styleP, xScale, oldAdvance, free);

    // Cover quad over the old glyphs.
    const pad = 0.04 * fs;
    let asc = 0, desc = 0;
    for (const g of removedGlyphs) {
      asc = Math.max(asc, g.ascent);
      desc = Math.min(desc, g.descent);
    }
    const perp = perpOf(first, dx, dy);
    const a0 = matchStart - pad, a1 = inkEnd + pad;
    const p0 = perp + desc - pad, p1 = perp + asc + pad;
    const pt = (a: number, p: number): [number, number] => [a * dx - p * dy, a * dy + p * dx];
    const quad = [pt(a0, p0), pt(a1, p0), pt(a1, p1), pt(a0, p1)];
    const bg = req.sample?.bg ?? [1, 1, 1];
    const q = quad.flat().map(fmtNum).join(' ');
    const parts: string[] = [];
    parts.push(`q /ErratumCover <</Q [${q}]>> BDC ${bg.map(fmtNum).join(' ')} rg`);
    parts.push(`${fmtNum(quad[0][0])} ${fmtNum(quad[0][1])} m ${fmtNum(quad[1][0])} ${fmtNum(quad[1][1])} l ${fmtNum(quad[2][0])} ${fmtNum(quad[2][1])} l ${fmtNum(quad[3][0])} ${fmtNum(quad[3][1])} l h f EMC Q`);

    // Visible redraw.
    const pageRes = this.resourcesFor(pageIndex, st, 0);
    let origRes = '';
    if (built.segments.some((s) => s.kind === 'orig') && orig instanceof PdfFont) {
      const ref = this.refForFont(orig);
      if (ref) origRes = this.addFontResource(pageRes, ref, 'ErrO');
    }
    const fbRes = await this.registerFallbacks(pageIndex, st, 0, built);
    if (!origRes) {
      // No usable original font at page level: draw everything with the bundled face.
      for (const seg of built.segments) if (seg.kind === 'orig') seg.kind = 'fallback';
    }
    const csNames = new Set<string>();
    const csd = getDict(this.doc.context, pageRes, 'ColorSpace');
    if (csd && !first.inForm) for (const [k] of csd.entries()) csNames.add(k.decodeText());
    const ink = invisible ? { space: 'rgb' as const, comps: req.sample?.ink ?? [0, 0, 0], rgb: req.sample?.ink ?? ([0, 0, 0] as RGB) } : first.fill;
    const w = new OpWriter(false);
    const anyFont = origRes || [...fbRes.values()][0];
    if (anyFont && built.segments.length) {
      const startRes = built.segments[0].kind === 'orig' ? origRes : (fbRes.get(built.segments[0].font) as string);
      w.raw('q BT');
      w.raw(fillColorOps(ink, csNames));
      w.raw(`${fmtNum(styleP.Tc)} Tc ${fmtNum(styleP.Tw)} Tw ${fmtNum(styleP.Th * 100)} Tz ${fmtNum(invisible ? 0 : first.Ts)} Ts 0 Tr`);
      w.raw(`${tmCtm.map(fmtNum).join(' ')} Tm`);
      w.raw(fontCmd(startRes, styleP.size));
      this.emitInsertion(w, built, startRes, styleP.size, fit.k, fit.tracking, fbRes);
      w.raw('ET Q');
    }
    parts.push(w.text());

    // Remove an invisible OCR word so the visible text is the only copy.
    if (invisible) {
      const glyphs = st.glyphs;
      const cls = (g: Glyph): 'L' | 'A' | 'R' => (removedSet.has(g.index) ? 'R' : 'L');
      const edits: { start: number; end: number; text: string }[] = [];
      let prevEnd = 0;
      for (const op of st.showOps) {
        if (op.stream !== first.stream) continue;
        const r = this.rewriteOp(op, glyphs, cls, op.continued ? prevEnd : 0, 0, -1, () => undefined, 0);
        prevEnd = r.endShift;
        if (r.text !== null) {
          const o = st.ops[first.stream][op.opIndex];
          edits.push({ start: o.start, end: o.end, text: r.text });
        }
      }
      if (edits.length) {
        const nb = splice(st.streams[first.stream].bytes, edits);
        if (first.stream === 0) st.streams[0].bytes = nb;
        else this.writeStream(pageIndex, st, first.stream, nb);
      }
    }

    // Append the overlay to the page content (wrapping the original once).
    let pageBytes = first.stream === 0 && invisible ? st.streams[0].bytes : pageContentBytes(this.doc.context, this.page(pageIndex));
    const head = new TextDecoder('latin1').decode(pageBytes.subarray(0, OVERLAY_MARK.length));
    if (head !== OVERLAY_MARK) pageBytes = concat(latin1(`${OVERLAY_MARK}\nq\n`), pageBytes, latin1('\nQ\n'));
    pageBytes = concat(pageBytes, latin1('\n' + parts.join('\n') + '\n'));
    this.recordToUnicode(orig, built);
    await this.embedFallbacks(built);
    this.writeStream(pageIndex, st, 0, pageBytes);
    const fallbackChars = built.segments.filter((s) => s.kind === 'fallback').flatMap((s) => s.glyphs.map((g) => g.ch)).join('');
    return {
      mode: 'cover',
      fit: fit.fit,
      fallbackChars,
      fallbackFace: fallbackChars ? (built.face?.postscript ?? face?.postscript) : undefined,
      faceReason: fallbackChars ? built.faceReason : undefined,
      missing: built.missing,
      scale: fit.k,
      tracking: fit.tracking,
      warning: warningFor(fit.fit, built.missing),
    };
  }

  private refForFont(font: PdfFont): PDFRef | undefined {
    const ctx = this.doc.context;
    const [num, gen] = font.key.split('_').map(Number);
    if (Number.isFinite(num) && Number.isFinite(gen) && /^\d+_\d+$/.test(font.key)) return PDFRef.of(num, gen);
    // Direct font dictionary: register it so the page can reference it.
    return ctx.register(font.dict);
  }

  /* ---------------------------- OCR layer ---------------------------- */

  /**
   * Adds an invisible (render mode 3) text layer from OCR words so a scanned
   * page becomes searchable and editable through the same engine.
   */
  async addOcrLayer(pageIndex: number, words: OcrWord[]): Promise<void> {
    if (!words.length) return;
    const face = defaultFace(false, false);
    const fb = await this.fallbacks.get(face, false);
    const st = this.state(pageIndex).content;
    const res = this.resourcesFor(pageIndex, st, 0);
    const name = this.addFontResource(res, fb.pdfFont.ref, 'ErrOCR');
    const w: string[] = ['BT 3 Tr'];
    for (const word of words) {
      const chars = Array.from(word.text).filter((c) => fb.has(c));
      if (!chars.length) continue;
      const codes = chars.map((c) => fb.encode(c) as number);
      const natural = codes.reduce((s, c) => s + fb.widthOf(c), 0) * word.size;
      const tz = natural > 0 ? Math.max(10, Math.min(1000, (word.width / natural) * 100)) : 100;
      const hexs = codes.map((c) => c.toString(16).padStart(4, '0')).join('');
      w.push(`/${name} ${fmtNum(word.size)} Tf ${fmtNum(tz)} Tz 1 0 0 1 ${fmtNum(word.x)} ${fmtNum(word.y)} Tm <${hexs}> Tj`);
    }
    w.push('ET');
    await fb.pdfFont.embed();
    let pageBytes = pageContentBytes(this.doc.context, this.page(pageIndex));
    const head = new TextDecoder('latin1').decode(pageBytes.subarray(0, OVERLAY_MARK.length));
    if (head !== OVERLAY_MARK) pageBytes = concat(latin1(`${OVERLAY_MARK}\nq\n`), pageBytes, latin1('\nQ\n'));
    pageBytes = concat(pageBytes, latin1('\n' + w.join('\n') + '\n'));
    this.writeStream(pageIndex, st, 0, pageBytes);
  }

  async save(): Promise<Uint8Array> {
    return this.doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  }
}

export interface OcrWord {
  text: string;
  /** Baseline start, user space. */
  x: number;
  y: number;
  /** Width of the word box, user units. */
  width: number;
  /** Estimated font size, user units. */
  size: number;
}

function warningFor(fit: FitKind, missing: string[]): string | undefined {
  if (missing.length) return `No font on this device can draw “${[...new Set(missing)].join('')}”; those characters were left out.`;
  if (fit === 'overflow') return 'The new text is wider than the space available, even condensed and set 8% smaller. It now runs into the neighbouring text.';
  return undefined;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function splice(bytes: Uint8Array, edits: { start: number; end: number; text: string }[]): Uint8Array {
  edits.sort((a, b) => a.start - b.start);
  const parts: Uint8Array[] = [];
  let pos = 0;
  for (const e of edits) {
    parts.push(bytes.subarray(pos, e.start));
    parts.push(latin1(` ${e.text} `));
    pos = e.end;
  }
  parts.push(bytes.subarray(pos));
  return concat(...parts);
}

/** Drops form / invisible glyphs hidden under an Erratum cover from the searchable text. */
function excludeCovered(content: PageContent): Glyph[] {
  if (!content.covers.length) return content.glyphs;
  return content.glyphs.map((g) => {
    if (!g.inForm && g.Tr !== 3 && g.Tr !== 7) return g;
    const cx = g.x + g.dx * g.width * 0.5 - g.dy * g.ascent * 0.4;
    const cy = g.y + g.dy * g.width * 0.5 + g.dx * g.ascent * 0.4;
    for (const q of content.covers) if (inQuad(q, cx, cy)) return { ...g, text: '', width: 0 };
    return g;
  });
}

function inQuad(q: number[], x: number, y: number): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const x1 = q[i * 2], y1 = q[i * 2 + 1];
    const x2 = q[((i + 1) % 4) * 2], y2 = q[((i + 1) % 4) * 2 + 1];
    const c = (x2 - x1) * (y - y1) - (y2 - y1) * (x - x1);
    if (Math.abs(c) < 1e-9) continue;
    const s = Math.sign(c);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

function previewFaceOf(g: Glyph): { previewFace: string; weight: number; italic: boolean } {
  const { face } = matchFace(g.font.baseFont, g.font.metrics);
  return { previewFace: faceFile(face, false), weight: face.weight, italic: face.italic };
}
