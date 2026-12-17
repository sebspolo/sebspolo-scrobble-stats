// IndexedDB persistence. Scrobbles are stored in chunks (one per fetched API page).
import type { Row } from './lastfm';

export interface SyncJob {
  from: number; // exclusive lower bound used was from (Last.fm `from` is inclusive; we pass maxTs+1)
  to: number; // fixed upper bound so pages never shift during a sync
  totalPages: number;
  done: number[]; // pages already stored
  expectedTotal: number;
  full: boolean;
}

export interface UserMeta {
  user: string; // lower-cased username (key)
  displayName: string;
  maxTs: number; // newest stored scrobble
  count: number; // stored scrobbles
  lastSyncAt: number; // ms
  job: SyncJob | null; // unfinished sync, resumable
}

interface Chunk {
  user: string;
  key: string;
  rows: Row[];
}

let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open('scrobbles', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('meta', { keyPath: 'user' });
        db.createObjectStore('chunks', { keyPath: ['user', 'key'] });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const userRange = (user: string) => IDBKeyRange.bound([user], [user, []]);

export async function getMeta(user: string): Promise<UserMeta | undefined> {
  const db = await open();
  return wrap(db.transaction('meta').objectStore('meta').get(user));
}

export async function listUsers(): Promise<UserMeta[]> {
  const db = await open();
  return wrap(db.transaction('meta').objectStore('meta').getAll());
}

export async function putMeta(meta: UserMeta) {
  const db = await open();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put(meta);
  await done(tx);
}

/** Store a page of rows and update the job's progress atomically. */
export async function putChunk(meta: UserMeta, key: string, rows: Row[]) {
  const db = await open();
  const tx = db.transaction(['chunks', 'meta'], 'readwrite');
  tx.objectStore('chunks').put({ user: meta.user, key, rows } satisfies Chunk);
  tx.objectStore('meta').put(meta);
  await done(tx);
}

export async function loadRows(user: string): Promise<Row[]> {
  const db = await open();
  const chunks: Chunk[] = await wrap(db.transaction('chunks').objectStore('chunks').getAll(userRange(user)));
  const out: Row[] = [];
  for (const c of chunks) for (const r of c.rows) out.push(r);
  return out;
}

export async function deleteUser(user: string) {
  const db = await open();
  const tx = db.transaction(['chunks', 'meta'], 'readwrite');
  tx.objectStore('chunks').delete(userRange(user));
  tx.objectStore('meta').delete(user);
  await done(tx);
}

/** Remove chunks belonging to an abandoned job (keys are prefixed with `${from}-${to}-`). */
export async function deleteChunksWithPrefix(user: string, prefix: string) {
  const db = await open();
  const tx = db.transaction('chunks', 'readwrite');
  tx.objectStore('chunks').delete(IDBKeyRange.bound([user, prefix], [user, prefix + '\uffff']));
  await done(tx);
}
