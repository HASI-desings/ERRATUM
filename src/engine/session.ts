/**
 * EditorSession: the document-level API the app talks to (through a worker).
 * Holds a working document for instant previews and undo, and replays the
 * edit history onto a fresh copy of the original for export.
 */
import { PDFDocument, PDFName, PDFRef, PDFStream, type PDFObject } from 'pdf-lib';
import { EditableDocument, type OcrWord, type ReplaceRequest, type ReplaceResult } from './edit/document';
import { findInPage, type FindOptions } from './find';
import { wordAt, type PageText } from './model/layout';
import type { Glyph, RGB } from './model/types';

export class PasswordError extends Error {
  constructor(readonly reason: 'needed' | 'incorrect') {
    super(reason === 'needed' ? 'This PDF is protected with a password.' : 'That password is not right.');
    this.name = 'PasswordError';
  }
}

export interface Quad {
  /** 8 numbers: four corners in user space (bottom-left, bottom-right, top-right, top-left). */
  q: number[];
}

export interface MatchInfo {
  id: string;
  page: number;
  start: number;
  end: number;
  text: string;
  before: string;
  after: string;
  quads: number[][];
  /** Size of the text in user units, for sampling and the inline editor. */
  fontSize: number;
}

export interface AtomicEdit extends ReplaceRequest {
  page: number;
  /** The text that was replaced, to verify replays. */
  old: string;
}

export interface HistoryEntry {
  label: string;
  edits: AtomicEdit[];
  results: ReplaceResult[];
  snapshot: PageSnapshot[];
}

interface PageSnapshot {
  page: number;
  contents: PDFObject | undefined;
  resources: PDFObject | undefined;
  forms: [PDFRef, PDFObject | undefined][];
}

export interface PageTextInfo {
  page: number;
  text: string;
  lines: { start: number; end: number; quad: number[]; fontSize: number }[];
  hasText: boolean;
  view: [number, number, number, number];
  rotate: number;
}

export async function decryptIfNeeded(bytes: Uint8Array, password?: string): Promise<{ bytes: Uint8Array; encrypted: boolean }> {
  try {
    await PDFDocument.load(bytes, { updateMetadata: false });
    return { bytes, encrypted: false };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!/encrypt/i.test(msg)) throw e;
  }
  if (!password) throw new PasswordError('needed');
  const { PDFDocument: Cantoo } = await import('@cantoo/pdf-lib');
  let doc;
  try {
    doc = await Cantoo.load(bytes, { password, updateMetadata: false });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/password/i.test(msg)) throw new PasswordError('incorrect');
    throw e;
  }
  const out = await doc.save({ useObjectStreams: true });
  return { bytes: out, encrypted: true };
}

export async function reEncrypt(bytes: Uint8Array, password: string): Promise<Uint8Array> {
  const { PDFDocument: Cantoo } = await import('@cantoo/pdf-lib');
  const doc = await Cantoo.load(bytes);
  doc.encrypt({ userPassword: password, ownerPassword: password });
  return doc.save();
}

export class EditorSession {
  private history: HistoryEntry[] = [];
  private cursor = 0;
  private readonly ocrLayers: { page: number; words: OcrWord[] }[] = [];
  private constructor(
    private readonly base: Uint8Array,
    private work: EditableDocument,
    readonly encrypted: boolean,
    private readonly password?: string,
  ) {}

  static async open(bytes: Uint8Array, password?: string): Promise<EditorSession> {
    const dec = await decryptIfNeeded(bytes, password);
    const work = await EditableDocument.load(dec.bytes);
    return new EditorSession(dec.bytes, work, dec.encrypted, password);
  }

  /** Decrypted bytes of the original (what the viewer renders for untouched pages). */
  get originalBytes(): Uint8Array {
    return this.base;
  }

  get pageCount(): number {
    return this.work.pageCount;
  }

  get canUndo(): boolean {
    return this.cursor > 0;
  }

  get canRedo(): boolean {
    return this.cursor < this.history.length;
  }

  get editCount(): number {
    return this.history.slice(0, this.cursor).reduce((s, h) => s + h.edits.length, 0);
  }

  /** Pages whose current state differs from the original. */
  editedPages(): number[] {
    const s = new Set<number>();
    for (const h of this.history.slice(0, this.cursor)) for (const e of h.edits) s.add(e.page);
    for (const o of this.ocrLayers) s.add(o.page);
    return [...s].sort((a, b) => a - b);
  }

  fallbackPages(): { page: number; reason: string }[] {
    const out = new Map<number, string>();
    for (const h of this.history.slice(0, this.cursor)) {
      h.results.forEach((r, i) => {
        if (r.mode === 'cover' && r.coverReason) out.set(h.edits[i].page, r.coverReason);
      });
    }
    return [...out.entries()].map(([page, reason]) => ({ page, reason })).sort((a, b) => a.page - b.page);
  }

  pageText(page: number): PageTextInfo {
    const st = this.work.state(page);
    const glyphs = st.content.glyphs;
    return {
      page,
      text: st.text.text,
      lines: st.text.lines.map((l) => ({
        start: l.charStart,
        end: l.charEnd,
        quad: quadFor(glyphs, l.glyphs),
        fontSize: l.fontSize,
      })),
      hasText: st.text.text.replace(/\s/g, '').length > 0,
      view: st.content.geometry.view,
      rotate: st.content.geometry.rotate,
    };
  }

  /** Per-char quads for a range (used for highlights). */
  rangeQuads(page: number, start: number, end: number): number[][] {
    return rangeQuads(this.work.state(page).content.glyphs, this.work.state(page).text, start, end);
  }

  find(page: number, query: string, opts: FindOptions): MatchInfo[] {
    const st = this.work.state(page);
    return findInPage(st.text, query, opts).map((r, i) => matchInfo(page, i, st.text, st.content.glyphs, r.start, r.end));
  }

  /** Word (or whole line) at a user-space point. */
  hitTest(page: number, x: number, y: number, unit: 'word' | 'line' = 'word'): MatchInfo | null {
    const st = this.work.state(page);
    const glyphs = st.content.glyphs;
    let best = -1;
    let bestDist = Infinity;
    for (let c = 0; c < st.text.charGlyph.length; c++) {
      const gi = st.text.charGlyph[c];
      if (gi < 0) continue;
      const g = glyphs[gi];
      const d = distToGlyph(g, x, y);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    if (best < 0) return null;
    const g = glyphs[st.text.charGlyph[best]];
    if (bestDist > g.fontSize * 0.6) return null;
    let s: number, e: number;
    if (unit === 'line') {
      const ln = st.text.lines.find((l) => best >= l.charStart && best < l.charEnd);
      if (!ln) return null;
      s = ln.charStart;
      e = ln.charEnd;
    } else [s, e] = wordAt(st.text, best);
    return matchInfo(page, 0, st.text, glyphs, s, e);
  }

  /** For each range, whether its replacement needs colours sampled from the rendered page. */
  needsSample(page: number, ranges: { start: number; end: number }[]): boolean[] {
    return ranges.map((r) => this.work.coverNeeded(page, r.start, r.end));
  }

  styleAt(page: number, start: number): ReturnType<EditableDocument['styleOf']> | null {
    const st = this.work.state(page);
    for (let c = start; c < st.text.charGlyph.length; c++) {
      const gi = st.text.charGlyph[c];
      if (gi >= 0) return this.work.styleOf(st.content.glyphs[gi]);
    }
    return null;
  }

  private snapshot(pages: number[]): PageSnapshot[] {
    const ctx = this.work.doc.context;
    return [...new Set(pages)].map((p) => {
      const node = this.work.page(p).node;
      const st = this.work.state(p);
      const forms: [PDFRef, PDFObject | undefined][] = [];
      for (const s of st.content.streams) {
        if (s.kind !== 'form' || !s.formKey) continue;
        const [n, g] = s.formKey.split('_').map(Number);
        if (!Number.isFinite(n)) continue;
        const ref = PDFRef.of(n, g);
        forms.push([ref, ctx.lookup(ref)]);
      }
      return { page: p, contents: node.get(pdfName('Contents')), resources: node.get(pdfName('Resources')), forms };
    });
  }

  private restore(snaps: PageSnapshot[]): void {
    const ctx = this.work.doc.context;
    for (const s of snaps) {
      const node = this.work.page(s.page).node;
      if (s.contents) node.set(pdfName('Contents'), s.contents);
      if (s.resources) node.set(pdfName('Resources'), s.resources);
      for (const [ref, obj] of s.forms) if (obj instanceof PDFStream) ctx.assign(ref, obj);
      this.work.invalidate(s.page);
    }
  }

  /**
   * Applies a batch of replacements as one undoable step. Items on the same
   * page are applied from last to first so earlier offsets stay valid.
   */
  async replace(items: (ReplaceRequest & { page: number })[], label = 'Edit'): Promise<ReplaceResult[]> {
    if (!items.length) return [];
    const ordered = items
      .map((it, i) => ({ it, i }))
      .sort((a, b) => a.it.page - b.it.page || b.it.start - a.it.start);
    const snapshot = this.snapshot(items.map((i) => i.page));
    const results: ReplaceResult[] = new Array(items.length);
    const edits: AtomicEdit[] = [];
    try {
      for (const { it, i } of ordered) {
        const old = this.work.state(it.page).text.text.slice(it.start, it.end);
        results[i] = await this.work.replace(it.page, it);
        edits.push({ ...it, old });
      }
    } catch (e) {
      this.restore(snapshot);
      throw e;
    }
    this.history = this.history.slice(0, this.cursor);
    this.history.push({ label, edits, results, snapshot });
    this.cursor = this.history.length;
    return results;
  }

  undo(): number[] {
    if (!this.canUndo) return [];
    const h = this.history[--this.cursor];
    this.restore(h.snapshot);
    return [...new Set(h.edits.map((e) => e.page))];
  }

  async redo(): Promise<number[]> {
    if (!this.canRedo) return [];
    const h = this.history[this.cursor];
    h.snapshot = this.snapshot(h.edits.map((e) => e.page));
    for (const e of h.edits) await this.work.replace(e.page, e);
    this.cursor++;
    return [...new Set(h.edits.map((e) => e.page))];
  }

  /** Adds OCR words as an invisible text layer (not undoable; part of the document). */
  async addOcr(page: number, words: OcrWord[]): Promise<void> {
    await this.work.addOcrLayer(page, words);
    this.ocrLayers.push({ page, words });
  }

  /** A one-page PDF of the page as it currently stands, for rendering. */
  async previewPage(page: number): Promise<Uint8Array> {
    const out = await PDFDocument.create({ updateMetadata: false });
    const [p] = await out.copyPages(this.work.doc, [page]);
    out.addPage(p);
    return out.save({ useObjectStreams: false });
  }

  /** Replays everything onto a fresh copy of the original and returns the edited PDF. */
  async exportPdf(opts: { keepPassword?: boolean } = {}): Promise<{ bytes: Uint8Array; fallbackPages: { page: number; reason: string }[] }> {
    const fresh = await EditableDocument.load(this.base);
    for (const o of this.ocrLayers) await fresh.addOcrLayer(o.page, o.words);
    for (const h of this.history.slice(0, this.cursor)) {
      for (const e of h.edits) {
        const now = fresh.state(e.page).text.text.slice(e.start, e.end);
        if (now !== e.old) throw new Error(`Export replay diverged on page ${e.page + 1}.`);
        await fresh.replace(e.page, e);
      }
    }
    fresh.doc.setModificationDate(new Date());
    fresh.doc.setProducer('Erratum');
    let bytes = await fresh.save();
    if (this.encrypted && opts.keepPassword && this.password) bytes = await reEncrypt(bytes, this.password);
    return { bytes, fallbackPages: [...fresh.fallbackPages.entries()].map(([page, reason]) => ({ page, reason })) };
  }
}

const pdfName = (s: string) => PDFName.of(s);

function glyphQuad(g: Glyph): number[] {
  const ax = g.dx, ay = g.dy;
  const px = -g.dy, py = g.dx;
  const w = Math.max(g.width, g.advance, 0);
  const p = (a: number, q: number) => [g.x + ax * a + px * q, g.y + ay * a + py * q];
  return [...p(0, g.descent), ...p(w, g.descent), ...p(w, g.ascent), ...p(0, g.ascent)];
}

function quadFor(glyphs: Glyph[], idx: number[]): number[] {
  if (!idx.length) return [0, 0, 0, 0, 0, 0, 0, 0];
  const gs = idx.map((i) => glyphs[i]);
  const f = gs[0];
  const ax = f.dx, ay = f.dy;
  let a0 = Infinity, a1 = -Infinity, lo = 0, hi = 0;
  const perp0 = -f.x * ay + f.y * ax;
  for (const g of gs) {
    const a = g.x * ax + g.y * ay;
    a0 = Math.min(a0, a);
    a1 = Math.max(a1, a + Math.max(g.width, 0));
    lo = Math.min(lo, g.descent);
    hi = Math.max(hi, g.ascent);
  }
  const pt = (a: number, p: number) => [a * ax - (perp0 + p) * ay, a * ay + (perp0 + p) * ax];
  return [...pt(a0, lo), ...pt(a1, lo), ...pt(a1, hi), ...pt(a0, hi)];
}

export function rangeQuads(glyphs: Glyph[], pt: PageText, start: number, end: number): number[][] {
  // One quad per line segment covered by the range.
  const byLine = new Map<number, number[]>();
  for (let c = start; c < end; c++) {
    const gi = pt.charGlyph[c];
    if (gi < 0) continue;
    const li = pt.glyphLine[gi];
    let arr = byLine.get(li);
    if (!arr) byLine.set(li, (arr = []));
    if (!arr.includes(gi)) arr.push(gi);
  }
  return [...byLine.values()].map((idx) => quadFor(glyphs, idx));
}

function matchInfo(page: number, i: number, pt: PageText, glyphs: Glyph[], start: number, end: number): MatchInfo {
  const lineStart = pt.text.lastIndexOf('\n', start - 1) + 1;
  let lineEnd = pt.text.indexOf('\n', end);
  if (lineEnd < 0) lineEnd = pt.text.length;
  let fontSize = 0;
  for (let c = start; c < end; c++) if (pt.charGlyph[c] >= 0) fontSize = Math.max(fontSize, glyphs[pt.charGlyph[c]].fontSize);
  return {
    id: `${page}:${start}:${end}:${i}`,
    page,
    start,
    end,
    text: pt.text.slice(start, end),
    before: pt.text.slice(Math.max(lineStart, start - 40), start),
    after: pt.text.slice(end, Math.min(lineEnd, end + 40)),
    quads: rangeQuads(glyphs, pt, start, end),
    fontSize,
  };
}

function distToGlyph(g: Glyph, x: number, y: number): number {
  const rx = x - g.x, ry = y - g.y;
  const a = rx * g.dx + ry * g.dy;
  const p = -rx * g.dy + ry * g.dx;
  const w = Math.max(g.width, 0.01);
  const da = a < 0 ? -a : a > w ? a - w : 0;
  const dp = p < g.descent ? g.descent - p : p > g.ascent ? p - g.ascent : 0;
  return Math.hypot(da, dp);
}

export { glyphQuad };
export type { RGB };
