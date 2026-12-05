/// <reference lib="webworker" />
import { EditorSession, PasswordError } from '../engine';
import type { Api, HistoryState, Method, WorkerRequest, WorkerResponse } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

let session: EditorSession | null = null;
const cancelled = new Set<number>();

const post = (msg: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

function need(): EditorSession {
  if (!session) throw new Error('No document is open.');
  return session;
}

function history(s: EditorSession): HistoryState {
  return {
    canUndo: s.canUndo,
    canRedo: s.canRedo,
    editCount: s.editCount,
    editedPages: s.editedPages(),
    fallbackPages: s.fallbackPages(),
  };
}

const yieldToEvents = () => new Promise<void>((r) => setTimeout(r, 0));

type Handlers = { [M in Method]: (p: Api[M][0], id: number) => Promise<Api[M][1]> | Api[M][1] };

const handlers: Handlers = {
  async open({ bytes, password }) {
    session = null;
    const s = await EditorSession.open(bytes, password);
    session = s;
    return { pageCount: s.pageCount, encrypted: s.encrypted, original: s.originalBytes.slice() };
  },
  pageText: ({ page }) => need().pageText(page),
  hitTest: ({ page, x, y, unit }) => need().hitTest(page, x, y, unit),
  styleAt: ({ page, start }) => need().styleAt(page, start),
  needsSample: ({ page, ranges }) => need().needsSample(page, ranges),
  rangeQuads: ({ page, start, end }) => need().rangeQuads(page, start, end),
  async find({ query, opts, pages }, id) {
    const s = need();
    const list = pages ?? Array.from({ length: s.pageCount }, (_, i) => i);
    let total = 0;
    let scanned = 0;
    for (const page of list) {
      if (cancelled.has(id)) {
        cancelled.delete(id);
        return { total, cancelled: true };
      }
      const matches = s.find(page, query, opts);
      scanned++;
      total += matches.length;
      if (matches.length || scanned % 8 === 0) post({ id, progress: { page, matches, scanned } });
      if (scanned % 4 === 0) await yieldToEvents();
    }
    return { total, cancelled: false };
  },
  async replace({ items, label }) {
    const s = need();
    const results = await s.replace(items, label);
    return { results, pages: [...new Set(items.map((i) => i.page))], history: history(s) };
  },
  undo() {
    const s = need();
    const pages = s.undo();
    return { pages, history: history(s) };
  },
  async redo() {
    const s = need();
    const pages = await s.redo();
    return { pages, history: history(s) };
  },
  preview: ({ page }) => need().previewPage(page),
  async addOcr({ page, words }) {
    const s = need();
    await s.addOcr(page, words);
    return { history: history(s) };
  },
  export: ({ keepPassword }) => need().exportPdf({ keepPassword }),
};

// Requests run one at a time so the document is never edited concurrently,
// except cancellation which must get through while a search is running.
let queue: Promise<void> = Promise.resolve();

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  if (req.method === 'cancel') {
    cancelled.add(req.params.target);
    return;
  }
  queue = queue.then(async () => {
    try {
      const fn = handlers[req.method] as (p: unknown, id: number) => unknown;
      const result = await fn(req.params, req.id);
      const transfer: Transferable[] = [];
      if (result instanceof Uint8Array) transfer.push(result.buffer);
      else if (result && typeof result === 'object') {
        for (const v of Object.values(result)) if (v instanceof Uint8Array) transfer.push(v.buffer);
      }
      post({ id: req.id, ok: true, result }, transfer);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      post({
        id: req.id,
        ok: false,
        error: { message: error.message, name: error.name, reason: error instanceof PasswordError ? error.reason : undefined },
      });
    }
  });
};
