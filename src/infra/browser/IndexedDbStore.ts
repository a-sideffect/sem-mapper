import type { ExclusiveLock, KeyValueStore } from './KeyValueRepository';
import { inProcessLock } from './KeyValueRepository';

const STORE = 'kv';

function promisify<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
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
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('Could not open the browser database'));
        req.onblocked = () => reject(new Error('The browser database is blocked by another open tab of Sem Mapper. Close the other tabs and reload.'));
      });
      this.dbPromise.catch(() => {
        this.dbPromise = null; // let a later call try again
      });
    }
    return this.dbPromise;
  }

  private async tx(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    return (await this.db()).transaction(STORE, mode).objectStore(STORE);
  }

  async get(key: string): Promise<unknown> {
    return promisify((await this.tx('readonly')).get(key));
  }

  async set(key: string, value: unknown): Promise<void> {
    await promisify((await this.tx('readwrite')).put(value, key));
  }

  async delete(key: string): Promise<void> {
    await promisify((await this.tx('readwrite')).delete(key));
  }

  /** Removes every value (used to reset the demo). */
  async clear(): Promise<void> {
    await promisify((await this.tx('readwrite')).clear());
  }

  async keys(prefix: string): Promise<string[]> {
    // '\uffff' sorts after every character used in keys, so the range is "everything starting with prefix"
    const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
    const keys = await promisify((await this.tx('readonly')).getAllKeys(range));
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
