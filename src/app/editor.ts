/**
 * Editor controller: owns the engine worker, the pdf.js documents used for
 * display, and all UI state. React subscribes through useSyncExternalStore.
 */
import { analyzeInk } from '../engine/raster';
import type { FindOptions, MatchInfo, PageTextInfo, ReplaceResult, RunStyle } from '../engine';
import type { HistoryState, ReplaceItem } from '../workers/protocol';
import { EngineClient, EngineError } from './engineClient';
import { loadPdf, quadsToBox, rasterize, type PDFDocumentProxy, type PDFPageProxy, type Raster } from './lib/pdfjs';
import { OCR_SCALE, recognise } from './lib/ocr';
import { saveRecent } from './lib/idb';

export type Phase =
  | { kind: 'empty' }
  | { kind: 'loading'; name: string; step: string }
  | { kind: 'password'; name: string; incorrect: boolean }
  | { kind: 'error'; title: string; detail: string }
  | { kind: 'ready' };

export interface PageMeta {
  width: number;
  height: number;
}

export interface FindState {
  query: string;
  opts: FindOptions;
  matches: MatchInfo[];
  active: number;
  running: boolean;
  scanned: number;
}

export interface EditTarget {
  match: MatchInfo;
  style: RunStyle | null;
}

export type ToastTone = 'info' | 'warn' | 'error' | 'done';
export interface Toast {
  id: number;
  tone: ToastTone;
  text: string;
  detail?: string;
}

export type OcrStatus = 'queued' | 'running' | 'done' | 'failed';

export interface Strike {
  id: number;
  page: number;
  quads: number[][];
}

export interface Snapshot {
  phase: Phase;
  fileName: string;
  pageCount: number;
  pages: PageMeta[];
  revs: number[];
  encrypted: boolean;
  history: HistoryState;
  find: FindState;
  findOpen: boolean;
  editing: EditTarget | null;
  ocr: Record<number, OcrStatus>;
  toasts: Toast[];
  busy: string | null;
  strikes: Strike[];
  /** Incremented whenever the active match should be scrolled into view. */
  focusTick: number;
}

const EMPTY_HISTORY: HistoryState = { canUndo: false, canRedo: false, editCount: 0, editedPages: [], fallbackPages: [] };
const EMPTY_FIND: FindState = { query: '', opts: { caseSensitive: false, wholeWord: false }, matches: [], active: -1, running: false, scanned: 0 };

const initial: Snapshot = {
  phase: { kind: 'empty' },
  fileName: '',
  pageCount: 0,
  pages: [],
  revs: [],
  encrypted: false,
  history: EMPTY_HISTORY,
  find: EMPTY_FIND,
  findOpen: false,
  editing: null,
  ocr: {},
  toasts: [],
  busy: null,
  strikes: [],
  focusTick: 0,
};

const cmp = (a: MatchInfo, b: MatchInfo) => a.page - b.page || a.start - b.start;

export class Editor {
  private snap: Snapshot = initial;
  private readonly listeners = new Set<() => void>();
  private engine: EngineClient | null = null;
  private original: PDFDocumentProxy | null = null;
  private previews = new Map<number, { rev: number; doc: Promise<PDFDocumentProxy> }>();
  private texts = new Map<number, { key: string; info: Promise<PageTextInfo> }>();
  private textRev: number[] = [];
  private rasters = new Map<number, { rev: number; raster: Promise<Raster> }>();
  private pendingBytes: Uint8Array | null = null;
  private password: string | undefined;
  private findCall: { id: number; promise: Promise<unknown>; remaining: number[] } | null = null;
  private scannedPages = new Set<number>();
  private ocrQueue: number[] = [];
  private ocrBusy = false;
  private toastSeq = 1;
  private strikeSeq = 1;
  private openSeq = 0;

  /* ---------------------------------------------------------------- store */

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = () => this.snap;

  private set(patch: Partial<Snapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  private setFind(patch: Partial<FindState>) {
    this.set({ find: { ...this.snap.find, ...patch } });
  }

  toast(tone: ToastTone, text: string, detail?: string, ttl = tone === 'error' ? 9000 : 5200) {
    const id = this.toastSeq++;
    this.set({ toasts: [...this.snap.toasts, { id, tone, text, detail }].slice(-4) });
    window.setTimeout(() => this.dismissToast(id), ttl);
  }

  dismissToast(id: number) {
    if (this.snap.toasts.some((t) => t.id === id)) this.set({ toasts: this.snap.toasts.filter((t) => t.id !== id) });
  }

  /* ----------------------------------------------------------------- open */

  async openFile(file: Blob, name: string) {
    const seq = ++this.openSeq;
    this.reset();
    this.set({ phase: { kind: 'loading', name, step: 'Reading file' }, fileName: name });
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      this.set({ phase: { kind: 'error', title: 'That file could not be read', detail: 'The browser refused to read it. Try choosing it again.' } });
      return;
    }
    if (!looksLikePdf(bytes)) {
      this.set({ phase: { kind: 'error', title: 'This is not a PDF', detail: `“${name}” does not start with a PDF header. Erratum only opens PDF documents.` } });
      return;
    }
    this.pendingBytes = bytes;
    await this.load(seq, undefined);
  }

  async submitPassword(password: string) {
    if (!this.pendingBytes) return;
    const seq = ++this.openSeq;
    this.set({ phase: { kind: 'loading', name: this.snap.fileName, step: 'Unlocking' } });
    await this.load(seq, password);
  }

  private async load(seq: number, password: string | undefined) {
    const name = this.snap.fileName;
    const bytes = this.pendingBytes;
    if (!bytes) return;
    this.engine ??= new EngineClient();
    try {
      this.set({ phase: { kind: 'loading', name, step: 'Reading the document structure' } });
      const res = await this.engine.request('open', { bytes: bytes.slice(), password });
      if (seq !== this.openSeq) return;
      this.set({ phase: { kind: 'loading', name, step: 'Measuring pages' } });
      const doc = await loadPdf(res.original);
      const pages: PageMeta[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const p = await doc.getPage(i);
        const vp = p.getViewport({ scale: 1 });
        pages.push({ width: vp.width, height: vp.height });
      }
      if (seq !== this.openSeq) {
        void doc.loadingTask.destroy();
        return;
      }
      this.original = doc;
      this.password = password;
      this.textRev = new Array(res.pageCount).fill(0);
      this.set({
        phase: { kind: 'ready' },
        pageCount: res.pageCount,
        pages,
        revs: new Array(res.pageCount).fill(0),
        encrypted: res.encrypted,
        history: EMPTY_HISTORY,
      });
      void this.remember(bytes, name, doc);
    } catch (err) {
      if (seq !== this.openSeq) return;
      if (err instanceof EngineError && (err.reason === 'needed' || err.reason === 'incorrect')) {
        this.set({ phase: { kind: 'password', name, incorrect: err.reason === 'incorrect' } });
        return;
      }
      const detail = err instanceof Error ? err.message : String(err);
      this.set({ phase: { kind: 'error', title: 'This PDF could not be opened', detail } });
    }
  }

  private async remember(bytes: Uint8Array, name: string, doc: PDFDocumentProxy) {
    try {
      const page = await doc.getPage(1);
      const vp = page.getViewport({ scale: 1 });
      const r = await rasterize(page, 220 / Math.max(vp.width, vp.height));
      const thumb = r.canvas.toDataURL('image/jpeg', 0.72);
      await saveRecent({ name, size: bytes.byteLength, pages: doc.numPages, thumb, blob: new Blob([bytes.slice().buffer], { type: 'application/pdf' }) });
    } catch {
      // Recents are a convenience; storage may be full or disabled.
    }
  }

  close() {
    this.openSeq++;
    this.reset();
    this.set({ ...initial, toasts: this.snap.toasts });
  }

  private reset() {
    if (this.findCall) this.engine?.cancel(this.findCall.id);
    this.findCall = null;
    void this.original?.loadingTask.destroy();
    this.original = null;
    for (const p of this.previews.values()) void p.doc.then((d) => d.loadingTask.destroy());
    this.previews.clear();
    this.texts.clear();
    this.rasters.clear();
    this.scannedPages.clear();
    this.ocrQueue = [];
    this.pendingBytes = null;
    this.password = undefined;
    this.set({ find: { ...EMPTY_FIND, opts: this.snap.find.opts }, editing: null, ocr: {}, strikes: [], busy: null });
  }

  /* ------------------------------------------------------------ rendering */

  /** The pdf.js page to draw for a page index, reflecting all edits. */
  async getPage(page: number): Promise<PDFPageProxy> {
    const rev = this.snap.revs[page] ?? 0;
    if (rev === 0) {
      if (!this.original) throw new Error('No document');
      return this.original.getPage(page + 1);
    }
    let entry = this.previews.get(page);
    if (!entry || entry.rev !== rev) {
      const old = entry;
      const doc = this.engine!.request('preview', { page }).then((bytes) => loadPdf(bytes));
      entry = { rev, doc };
      this.previews.set(page, entry);
      if (old) void old.doc.then((d) => window.setTimeout(() => void d.loadingTask.destroy(), 4000)).catch(() => undefined);
    }
    return (await entry.doc).getPage(1);
  }

  pageText(page: number): Promise<PageTextInfo> {
    const key = `${this.snap.revs[page] ?? 0}:${this.textRev[page] ?? 0}`;
    const hit = this.texts.get(page);
    if (hit && hit.key === key) return hit.info;
    const info = this.engine!.request('pageText', { page });
    this.texts.set(page, { key, info });
    info.catch(() => this.texts.delete(page));
    return info;
  }

  /** Called when a page scrolls into view. Queues OCR for pages without text. */
  async pageVisible(page: number) {
    if (!this.engine || this.snap.phase.kind !== 'ready') return;
    if (this.snap.ocr[page]) return;
    try {
      const info = await this.pageText(page);
      if (!info.hasText && !this.snap.ocr[page]) this.queueOcr(page, true);
    } catch {
      // Page text is re-requested on the next visit.
    }
  }

  private async raster(page: number): Promise<Raster> {
    const rev = this.snap.revs[page] ?? 0;
    const hit = this.rasters.get(page);
    if (hit && hit.rev === rev) return hit.raster;
    const raster = this.getPage(page).then((p) => rasterize(p, 2));
    this.rasters.set(page, { rev, raster });
    raster.catch(() => this.rasters.delete(page));
    return raster;
  }

  /* ------------------------------------------------------------------ OCR */

  queueOcr(page: number, front = false) {
    if (this.snap.ocr[page] === 'running' || this.snap.ocr[page] === 'done') return;
    this.ocrQueue = this.ocrQueue.filter((p) => p !== page);
    if (front) this.ocrQueue.unshift(page);
    else this.ocrQueue.push(page);
    this.set({ ocr: { ...this.snap.ocr, [page]: 'queued' } });
    void this.pumpOcr();
  }

  private async pumpOcr() {
    if (this.ocrBusy) return;
    this.ocrBusy = true;
    const seq = this.openSeq;
    try {
      while (this.ocrQueue.length && seq === this.openSeq) {
        const page = this.ocrQueue.shift()!;
        this.set({ ocr: { ...this.snap.ocr, [page]: 'running' } });
        try {
          const pdfPage = await this.getPage(page);
          const r = await rasterize(pdfPage, OCR_SCALE);
          const words = await recognise(r.canvas, r.viewport);
          if (seq !== this.openSeq) return;
          await this.withFindPaused(async () => {
            await this.engine!.request('addOcr', { page, words });
            this.textRev[page] = (this.textRev[page] ?? 0) + 1;
            return [page];
          });
          this.set({ ocr: { ...this.snap.ocr, [page]: 'done' } });
        } catch (err) {
          if (seq !== this.openSeq) return;
          this.set({ ocr: { ...this.snap.ocr, [page]: 'failed' } });
          this.toast('error', `Page ${page + 1} could not be read`, err instanceof Error ? err.message : undefined);
        }
      }
    } finally {
      this.ocrBusy = false;
    }
  }

  /* ----------------------------------------------------------------- find */

  setFindOpen(open: boolean) {
    this.set({ findOpen: open });
    if (!open) this.setFind({ active: this.snap.find.active });
  }

  search(query: string, opts: FindOptions = this.snap.find.opts) {
    if (!this.engine || this.snap.phase.kind !== 'ready') {
      this.setFind({ query, opts });
      return;
    }
    if (this.findCall) this.engine.cancel(this.findCall.id);
    this.findCall = null;
    this.scannedPages.clear();
    this.setFind({ query, opts, matches: [], active: -1, running: !!query, scanned: 0 });
    if (!query) return;
    this.runFind(Array.from({ length: this.snap.pageCount }, (_, i) => i));
  }

  private runFind(pages: number[]) {
    const engine = this.engine!;
    const { query, opts } = this.snap.find;
    const remaining = pages.slice();
    const call = engine.call('find', { query, opts, pages }, (p) => {
      if (this.findCall?.id !== call.id) return;
      this.scannedPages.add(p.page);
      const i = remaining.indexOf(p.page);
      if (i >= 0) remaining.splice(0, i + 1);
      const f = this.snap.find;
      const matches = p.matches.length ? [...f.matches.filter((m) => m.page !== p.page), ...p.matches].sort(cmp) : f.matches;
      const first = f.active < 0 && matches.length > 0;
      this.setFind({ matches, scanned: this.scannedPages.size, active: first ? 0 : f.active });
      if (first) this.set({ focusTick: this.snap.focusTick + 1 });
    });
    this.findCall = { id: call.id, promise: call.promise, remaining };
    this.setFind({ running: true });
    call.promise
      .then((res) => {
        if (this.findCall?.id !== call.id) return;
        this.findCall = null;
        if (!res.cancelled) {
          for (const p of pages) this.scannedPages.add(p);
          this.setFind({ running: false, scanned: this.scannedPages.size });
        }
      })
      .catch((err: unknown) => {
        if (this.findCall?.id !== call.id) return;
        this.findCall = null;
        this.setFind({ running: false });
        this.toast('error', 'Search stopped', err instanceof Error ? err.message : undefined);
      });
  }

  cancelSearch() {
    if (!this.findCall || !this.engine) return;
    this.engine.cancel(this.findCall.id);
    this.findCall = null;
    this.setFind({ running: false });
  }

  /**
   * Runs a document mutation with any running search paused, then refreshes
   * matches on the changed pages and resumes the search where it stopped.
   */
  private async withFindPaused<T extends number[]>(fn: () => Promise<T>): Promise<T> {
    let resume: number[] = [];
    const running = this.findCall;
    if (running && this.engine) {
      this.engine.cancel(running.id);
      this.findCall = null;
      await running.promise.catch(() => undefined);
      resume = running.remaining.slice();
    }
    const changed = await fn();
    const { query, opts } = this.snap.find;
    if (query && this.engine) {
      const refresh = changed.filter((p) => this.scannedPages.has(p) || !resume.includes(p));
      if (refresh.length) {
        const fresh: MatchInfo[] = [];
        await this.engine.call('find', { query, opts, pages: refresh }, (p) => fresh.push(...p.matches)).promise;
        const keep = this.snap.find.matches.filter((m) => !refresh.includes(m.page));
        this.setFind({ matches: [...keep, ...fresh].sort(cmp) });
      }
      const rest = resume.filter((p) => !refresh.includes(p));
      if (rest.length) this.runFind(rest);
      else if (running) this.setFind({ running: false });
    }
    return changed;
  }

  setActive(index: number) {
    const n = this.snap.find.matches.length;
    if (!n) return;
    this.setFind({ active: ((index % n) + n) % n });
    this.set({ focusTick: this.snap.focusTick + 1 });
  }

  next() {
    this.setActive(this.snap.find.active + 1);
  }

  prev() {
    this.setActive(this.snap.find.active - 1);
  }

  /* ---------------------------------------------------------------- edits */

  private async buildItems(entries: { page: number; start: number; end: number; text: string }[]): Promise<ReplaceItem[]> {
    const byPage = new Map<number, typeof entries>();
    for (const e of entries) byPage.set(e.page, [...(byPage.get(e.page) ?? []), e]);
    const items: ReplaceItem[] = [];
    for (const [page, list] of byPage) {
      const flags = await this.engine!.request('needsSample', { page, ranges: list.map((e) => ({ start: e.start, end: e.end })) });
      const scanned = this.snap.ocr[page] === 'done';
      let raster: Raster | null = null;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        const item: ReplaceItem = { page, start: e.start, end: e.end, text: e.text };
        if (flags[i]) {
          raster ??= await this.raster(page);
          const quads = await this.engine!.request('rangeQuads', { page, start: e.start, end: e.end });
          if (quads.length) {
            const box = quadsToBox(raster.viewport, quads, 3);
            const an = analyzeInk(raster.data, raster.width, raster.height, box);
            const px = 1 / raster.viewport.scale;
            item.sample = {
              bg: an.bg,
              ink: an.ink,
              type: scanned ? { serif: an.serif, bold: an.bold, xHeight: (an.xHeightPx ?? 0) * px, capHeight: (an.capHeightPx ?? 0) * px } : undefined,
            };
          }
        }
        items.push(item);
      }
    }
    return items;
  }

  private async apply(entries: { page: number; start: number; end: number; text: string }[], label: string): Promise<ReplaceResult[] | null> {
    if (!this.engine || !entries.length) return null;
    this.set({ busy: label });
    try {
      let results: ReplaceResult[] = [];
      await this.withFindPaused(async () => {
        const items = await this.buildItems(entries);
        const res = await this.engine!.request('replace', { items, label });
        results = res.results;
        this.bump(res.pages);
        this.set({ history: res.history });
        return res.pages;
      });
      this.report(results);
      return results;
    } catch (err) {
      this.toast('error', 'The edit could not be made', err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      this.set({ busy: null });
    }
  }

  private bump(pages: number[]) {
    const revs = this.snap.revs.slice();
    for (const p of pages) revs[p] = (revs[p] ?? 0) + 1;
    this.set({ revs });
  }

  private report(results: ReplaceResult[]) {
    const overflow = results.filter((r) => r.fit === 'overflow');
    const fitted = results.filter((r) => r.fit === 'condensed' || r.fit === 'scaled');
    const scanned = results.filter((r) => r.coverReason?.startsWith('Invisible'));
    const borrowed = results.filter((r) => r.fallbackChars && !r.coverReason?.startsWith('Invisible'));
    const faces = [...new Set(borrowed.map((r) => r.fallbackFace ?? 'a matching face'))];
    if (overflow.length) {
      this.toast('warn', overflow.length === 1 ? 'The new text is wider than the space it had' : `${overflow.length} edits are wider than the space they had`, overflow[0].warning);
    } else if (fitted.length) {
      const r = fitted[0];
      const how = r.fit === 'scaled' ? `set ${Math.round((1 - r.scale) * 100)}% smaller` : 'tracked a little tighter';
      this.toast('info', fitted.length === 1 ? `Fitted: ${how}` : `${fitted.length} edits fitted to their line`, 'So the line keeps its original length.');
    }
    if (faces.length) {
      const chars = [...new Set(borrowed.map((r) => r.fallbackChars).join(''))].join('');
      this.toast('info', `Borrowed ${chars.length === 1 ? `“${chars}”` : `${chars.length} letters`} from ${faces.join(', ')}`, 'The original font did not include them; the closest match was scaled to fit.');
    }
    if (scanned.length) {
      this.toast('info', 'Redrawn to match the scan', `Set in ${scanned[0].fallbackFace ?? 'a matching face'}, sized to the scanned letters, on the sampled paper colour.`);
    }
  }

  async replaceActive(text: string, advance: 'stay' | 'next' = 'stay') {
    const f = this.snap.find;
    let index = f.active;
    if (advance === 'next') index = (index + 1) % Math.max(1, f.matches.length);
    const m = f.matches[index];
    if (!m) return;
    const res = await this.apply([{ page: m.page, start: m.start, end: m.end, text }], `Replace “${m.text}”`);
    if (!res) return;
    this.strike(m.page, [m.quads]);
    const after = this.snap.find.matches;
    const next = after.findIndex((x) => x.page > m.page || (x.page === m.page && x.start >= m.start + text.length));
    this.setFind({ active: after.length ? (next < 0 ? 0 : next) : -1 });
    this.set({ focusTick: this.snap.focusTick + 1 });
  }

  async replaceMany(ids: Set<string>, text: string): Promise<boolean> {
    const chosen = this.snap.find.matches.filter((m) => ids.has(m.id));
    if (!chosen.length) return false;
    const res = await this.apply(
      chosen.map((m) => ({ page: m.page, start: m.start, end: m.end, text })),
      `Replace ${chosen.length} × “${this.snap.find.query}”`,
    );
    if (!res) return false;
    const byPage = new Map<number, number[][][]>();
    for (const m of chosen) byPage.set(m.page, [...(byPage.get(m.page) ?? []), m.quads]);
    for (const [page, q] of byPage) this.strike(page, q);
    this.setFind({ active: this.snap.find.matches.length ? 0 : -1 });
    const n = res.filter((r) => r.mode !== 'noop').length;
    this.toast('done', `Replaced ${n} ${n === 1 ? 'match' : 'matches'}`);
    return true;
  }

  private strike(page: number, quadSets: number[][][]) {
    const added = quadSets.map((quads) => ({ id: this.strikeSeq++, page, quads }));
    this.set({ strikes: [...this.snap.strikes, ...added] });
    window.setTimeout(() => this.set({ strikes: this.snap.strikes.filter((s) => !added.includes(s)) }), 1400);
  }

  /* --------------------------------------------------------- inline edits */

  async beginEdit(page: number, x: number, y: number, unit: 'word' | 'line') {
    if (!this.engine || this.snap.busy) return;
    const match = await this.engine.request('hitTest', { page, x, y, unit });
    if (!match) {
      this.set({ editing: null });
      return;
    }
    const style = await this.engine.request('styleAt', { page, start: match.start });
    this.set({ editing: { match, style } });
  }

  editMatch(match: MatchInfo) {
    void this.engine?.request('styleAt', { page: match.page, start: match.start }).then((style) => this.set({ editing: { match, style } }));
  }

  cancelEdit() {
    this.set({ editing: null });
  }

  async commitEdit(text: string) {
    const e = this.snap.editing;
    if (!e) return;
    this.set({ editing: null });
    if (text === e.match.text) return;
    await this.apply([{ page: e.match.page, start: e.match.start, end: e.match.end, text }], `Edit “${e.match.text}”`);
  }

  /* -------------------------------------------------------------- history */

  async undo() {
    if (!this.engine || !this.snap.history.canUndo || this.snap.busy) return;
    this.set({ editing: null });
    await this.withFindPaused(async () => {
      const r = await this.engine!.request('undo', {});
      this.bump(r.pages);
      this.set({ history: r.history });
      return r.pages;
    });
  }

  async redo() {
    if (!this.engine || !this.snap.history.canRedo || this.snap.busy) return;
    this.set({ editing: null, busy: 'Redo' });
    try {
      await this.withFindPaused(async () => {
        const r = await this.engine!.request('redo', {});
        this.bump(r.pages);
        this.set({ history: r.history });
        return r.pages;
      });
    } finally {
      this.set({ busy: null });
    }
  }

  /* --------------------------------------------------------------- export */

  get exportName(): string {
    const base = this.snap.fileName.replace(/\.pdf$/i, '') || 'document';
    return `${base}-edited.pdf`;
  }

  hasPassword(): boolean {
    return this.password !== undefined;
  }

  async exportFile(keepPassword: boolean): Promise<{ file: File; fallbackPages: { page: number; reason: string }[] } | null> {
    if (!this.engine) return null;
    this.set({ busy: 'Preparing PDF' });
    try {
      const r = await this.engine.request('export', { keepPassword });
      const file = new File([r.bytes.slice().buffer], this.exportName, { type: 'application/pdf' });
      return { file, fallbackPages: r.fallbackPages };
    } catch (err) {
      this.toast('error', 'Export failed', err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      this.set({ busy: null });
    }
  }
}

function looksLikePdf(b: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(b.subarray(0, Math.min(b.length, 1024)));
  return head.includes('%PDF-');
}

export const editor = new Editor();
