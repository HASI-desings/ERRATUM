/**
 * Minimal IndexedDB access for recents and files shared to the app.
 * Everything stays on the device.
 */
const DB = 'erratum';
const VERSION = 1;
export const RECENTS = 'recents';
export const SHARED = 'shared';

export interface RecentFile {
  id: string;
  name: string;
  size: number;
  pages: number;
  openedAt: number;
  /** Small JPEG data URL of page one. */
  thumb: string;
  blob: Blob;
}

export interface SharedFile {
  id: string;
  name: string;
  blob: Blob;
  at: number;
}

const MAX_RECENTS = 8;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(RECENTS)) db.createObjectStore(RECENTS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(SHARED)) db.createObjectStore(SHARED, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB is unavailable.'));
  });
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        let value: T | undefined;
        if (req) req.onsuccess = () => (value = req.result);
        t.oncomplete = () => {
          db.close();
          resolve(value);
        };
        t.onerror = () => {
          db.close();
          reject(t.error ?? new Error('IndexedDB transaction failed.'));
        };
      }),
  );
}

export async function listRecents(): Promise<RecentFile[]> {
  const all = (await tx<RecentFile[]>(RECENTS, 'readonly', (s) => s.getAll() as IDBRequest<RecentFile[]>)) ?? [];
  return all.sort((a, b) => b.openedAt - a.openedAt);
}

export async function saveRecent(file: Omit<RecentFile, 'id' | 'openedAt'>): Promise<void> {
  const all = await listRecents();
  const same = all.find((r) => r.name === file.name && r.size === file.size);
  const id = same?.id ?? crypto.randomUUID();
  await tx(RECENTS, 'readwrite', (s) => s.put({ ...file, id, openedAt: Date.now() }));
  const stale = (await listRecents()).slice(MAX_RECENTS);
  for (const r of stale) await removeRecent(r.id);
}

export async function removeRecent(id: string): Promise<void> {
  await tx(RECENTS, 'readwrite', (s) => s.delete(id));
}

export async function takeSharedFiles(): Promise<SharedFile[]> {
  const all = (await tx<SharedFile[]>(SHARED, 'readonly', (s) => s.getAll() as IDBRequest<SharedFile[]>)) ?? [];
  await tx(SHARED, 'readwrite', (s) => s.clear());
  return all.sort((a, b) => b.at - a.at);
}

export async function putShared(file: SharedFile): Promise<void> {
  await tx(SHARED, 'readwrite', (s) => s.put(file));
}
