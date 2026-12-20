import type { ExclusiveLock, KeyValueStore } from './KeyValueRepository';
import { inProcessLock } from './KeyValueRepository';

const STORE = 'kv';

function formatDbError(err: unknown, fallback: string): Error {
  const e = err as { name?: string; message?: string } | null | undefined;
  if (e?.name === 'QuotaExceededError') {
    return new Error('Browser storage is full. Export a backup of your plan and clear unused site data or scenarios before saving again.');
  }
  return err instanceof Error ? err : new Error(e?.message ?? fallback);
}

function promisify<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(formatDbError(req.error, 'IndexedDB request failed'));
  });
}

function waitTx(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(formatDbError(tx.error, 'Browser storage transaction was aborted.'));
    tx.onerror = () => reject(formatDbError(tx.error, 'Browser storage transaction failed.'));
  });
}

/**
 * KeyValueStore in the browser's IndexedDB. The data lives only in this browser, on this device:
 * nothing is sent to the site that hosts the app.
 */
export class IndexedDbStore implements KeyValueStore {
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(private readonly dbName = 'sem-mapper') {}

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
          reject(new Error('This browser cannot store data (IndexedDB is not available). Try another browser, or leave private browsing.'));
          return;
        }
        const req = indexedDB.open(this.dbName, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
        };
        req.onsuccess = () => {
          const database = req.result;
          database.onclose = () => {
            this.dbPromise = null;
          };
          database.onversionchange = () => {
            database.close();
            this.dbPromise = null;
          };
          resolve(database);
        };
        req.onerror = () => reject(formatDbError(req.error, 'Could not open the browser database'));
        req.onblocked = () => reject(new Error('The browser database is blocked by another open tab of Sem Mapper. Close the other tabs and reload.'));
      });
      this.dbPromise.catch(() => {
        this.dbPromise = null; // let a later call try again
      });
    }
    return this.dbPromise;
  }

  private async openTx(mode: IDBTransactionMode): Promise<{ tx: IDBTransaction; store: IDBObjectStore }> {
    const tx = (await this.db()).transaction(STORE, mode);
    return { tx, store: tx.objectStore(STORE) };
  }

  async get(key: string): Promise<unknown> {
    const { store } = await this.openTx('readonly');
    return promisify(store.get(key));
  }

  async set(key: string, value: unknown): Promise<void> {
    const { tx, store } = await this.openTx('readwrite');
    const done = waitTx(tx);
    await promisify(store.put(value, key));
    await done;
  }

  async delete(key: string): Promise<void> {
    const { tx, store } = await this.openTx('readwrite');
    const done = waitTx(tx);
    await promisify(store.delete(key));
    await done;
  }

  /** Removes every value (used to reset the demo). */
  async clear(): Promise<void> {
    const { tx, store } = await this.openTx('readwrite');
    const done = waitTx(tx);
    await promisify(store.clear());
    await done;
  }

  async keys(prefix: string): Promise<string[]> {
    // '\uffff' sorts after every character used in keys, so the range is "everything starting with prefix"
    const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
    const { store } = await this.openTx('readonly');
    const keys = await promisify(store.getAllKeys(range));
    return keys.map(String);
  }
}

/** A Web Lock shared by every tab of the app, so two tabs never write at the same moment. Falls back to a per-tab queue. */
export function webLock(name = 'sem-mapper-storage'): ExclusiveLock {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return inProcessLock();
  return <T>(fn: () => Promise<T>) => locks.request(name, fn) as Promise<T>;
}

/** Asks the browser not to clear the stored data when disk space runs low. Best effort: the browser may say no. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
