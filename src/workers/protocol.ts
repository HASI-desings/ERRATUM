import type { FindOptions, MatchInfo, OcrWord, PageTextInfo, ReplaceRequest, ReplaceResult, RunStyle } from '../engine';

export interface OpenResult {
  pageCount: number;
  encrypted: boolean;
  /** Decrypted original bytes for rendering untouched pages. */
  original: Uint8Array;
}

export interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
  editCount: number;
  editedPages: number[];
  fallbackPages: { page: number; reason: string }[];
}

export type ReplaceItem = ReplaceRequest & { page: number };

/** Request name -> [params, result] */
export interface Api {
  open: [{ bytes: Uint8Array; password?: string }, OpenResult];
  pageText: [{ page: number }, PageTextInfo];
  hitTest: [{ page: number; x: number; y: number; unit: 'word' | 'line' }, MatchInfo | null];
  styleAt: [{ page: number; start: number }, RunStyle | null];
  needsSample: [{ page: number; ranges: { start: number; end: number }[] }, boolean[]];
  rangeQuads: [{ page: number; start: number; end: number }, number[][]];
  find: [{ query: string; opts: FindOptions; pages?: number[] }, { total: number; cancelled: boolean }];
  replace: [{ items: ReplaceItem[]; label: string }, { results: ReplaceResult[]; pages: number[]; history: HistoryState }];
  undo: [Record<string, never>, { pages: number[]; history: HistoryState }];
  redo: [Record<string, never>, { pages: number[]; history: HistoryState }];
  preview: [{ page: number }, Uint8Array];
  addOcr: [{ page: number; words: OcrWord[] }, { history: HistoryState }];
  export: [{ keepPassword: boolean }, { bytes: Uint8Array; fallbackPages: { page: number; reason: string }[] }];
}

export type Method = keyof Api;

export type WorkerRequest = { [M in Method]: { id: number; method: M; params: Api[M][0] } }[Method] | { id: number; method: 'cancel'; params: { target: number } };

export type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: { message: string; name: string; reason?: string } }
  | { id: number; progress: { page: number; matches: MatchInfo[]; scanned: number } };
