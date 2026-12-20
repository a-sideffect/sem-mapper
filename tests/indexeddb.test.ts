import { afterEach, describe, expect, it } from 'vitest';
import { IndexedDbStore } from '../src/infra/browser/IndexedDbStore';

const origIndexedDB = globalThis.indexedDB;

afterEach(() => {
  if (origIndexedDB === undefined) delete (globalThis as { indexedDB?: unknown }).indexedDB;
  else globalThis.indexedDB = origIndexedDB;
});

function installMockIndexedDB(opts: { abortWith?: { name: string; message: string } } = {}) {
  let openCount = 0;
  let lastDb: { onclose: (() => void) | null; onversionchange: (() => void) | null; closed: boolean } | null = null;
  let abortWith = opts.abortWith;

  const mock = {
    open() {
      openCount++;
      const openReq: Record<string, unknown> = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => ({}),
        onclose: null as (() => void) | null,
        onversionchange: null as (() => void) | null,
        closed: false,
        close() {
          db.closed = true;
        },
        transaction() {
          const tx: Record<string, unknown> = {
            error: null,
            oncomplete: null,
            onabort: null,
            onerror: null,
            objectStore() {
              const makeReq = (result?: unknown) => {
                const req: Record<string, unknown> = { result, error: null, onsuccess: null, onerror: null };
                queueMicrotask(() => {
                  (req.onsuccess as (() => void) | null)?.();
                  queueMicrotask(() => {
                    if (abortWith) {
                      tx.error = abortWith;
                      (tx.onabort as (() => void) | null)?.();
                    } else {
                      (tx.oncomplete as (() => void) | null)?.();
                    }
                  });
                });
                return req;
              };
              return {
                get: () => makeReq(undefined),
                put: () => makeReq(undefined),
                delete: () => makeReq(undefined),
                clear: () => makeReq(undefined),
                getAllKeys: () => makeReq([]),
              };
            },
          };
          return tx;
        },
      };
      lastDb = db;
      openReq.result = db;
      queueMicrotask(() => (openReq.onsuccess as (() => void) | null)?.());
      return openReq;
    },
  };
  globalThis.indexedDB = mock as unknown as IDBFactory;
  return {
    getOpenCount: () => openCount,
    getLastDb: () => lastDb,
    setAbortWith: (err: { name: string; message: string } | undefined) => {
      abortWith = err;
    },
  };
}

describe('IndexedDbStore resilience', () => {
  it('waits for transaction completion and rejects with a friendly message on QuotaExceededError abort', async () => {
    const h = installMockIndexedDB({ abortWith: { name: 'QuotaExceededError', message: 'quota exceeded' } });
    const store = new IndexedDbStore('test-quota');
    await expect(store.set('k', { a: 1 })).rejects.toThrow(/storage is full/i);
    h.setAbortWith(undefined);
    await expect(store.set('k', { a: 2 })).resolves.toBeUndefined();
  });

  it('clears the cached database handle on onclose and onversionchange so later calls reopen cleanly', async () => {
    const h = installMockIndexedDB();
    const store = new IndexedDbStore('test-reopen');
    await store.set('k', 1);
    expect(h.getOpenCount()).toBe(1);

    h.getLastDb()?.onclose?.();
    await store.set('k', 2);
    expect(h.getOpenCount()).toBe(2);

    const db2 = h.getLastDb();
    db2?.onversionchange?.();
    expect(db2?.closed).toBe(true);
    await store.set('k', 3);
    expect(h.getOpenCount()).toBe(3);
  });
});
