import type { MatchInfo } from '../engine';
import type { Api, Method, WorkerRequest, WorkerResponse } from '../workers/protocol';

export class EngineError extends Error {
  constructor(
    message: string,
    readonly kind: string,
    readonly reason?: string,
  ) {
    super(message);
  }
}

type Pending = {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  onProgress?: (p: { page: number; matches: MatchInfo[]; scanned: number }) => void;
};

/** Typed RPC client for the engine worker. */
export class EngineClient {
  private readonly worker: Worker;
  private seq = 1;
  private readonly pending = new Map<number, Pending>();

  constructor() {
    this.worker = new Worker(new URL('../workers/engine.worker.ts', import.meta.url), { type: 'module', name: 'erratum-engine' });
    this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      if ('progress' in msg) {
        p.onProgress?.(msg.progress);
        return;
      }
      this.pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new EngineError(msg.error.message, msg.error.name, msg.error.reason));
    };
  }

  call<M extends Method>(method: M, params: Api[M][0], onProgress?: Pending['onProgress']): { id: number; promise: Promise<Api[M][1]> } {
    const id = this.seq++;
    const promise = new Promise<Api[M][1]>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
    });
    const transfer: Transferable[] = [];
    if (method === 'open') transfer.push((params as Api['open'][0]).bytes.buffer);
    this.worker.postMessage({ id, method, params } as WorkerRequest, transfer);
    return { id, promise };
  }

  request<M extends Method>(method: M, params: Api[M][0]): Promise<Api[M][1]> {
    return this.call(method, params).promise;
  }

  cancel(target: number): void {
    this.worker.postMessage({ id: this.seq++, method: 'cancel', params: { target } } as WorkerRequest);
  }
}
