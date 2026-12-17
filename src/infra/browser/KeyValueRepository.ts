import type { Clock } from '../../app/ports/Clock';
import {
  COLLECTIONS,
  RepositoryError,
  RevisionConflictError,
  backupIdFor,
  isEnvelope,
  validateBackupId,
  validateKey,
  type Collection,
  type DocKey,
  type Envelope,
  type Repository,
  type WriteOptions,
} from '../../app/ports/Repository';

/** A small async key-value store. IndexedDbStore in the browser, MemoryKeyValueStore in tests. Values are plain JSON data. */
export interface KeyValueStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  /** Keys that start with the prefix, in any order. */
  keys(prefix: string): Promise<string[]>;
}

/**
 * Runs `fn` while no other write is running. In the browser this is a Web Lock, so two open tabs cannot
 * both write from the same revision; in tests an in-process queue.
 */
export type ExclusiveLock = <T>(fn: () => Promise<T>) => Promise<T>;

/** A lock for one JavaScript context: calls run one after another. */
export function inProcessLock(): ExclusiveLock {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => undefined);
    return run;
  };
}

const docKey = (key: DocKey) => `doc/${key.collection}/${key.id}`;
const backupPrefix = (key: DocKey) => `backup/${key.collection}/${key.id}/`;

/**
 * Repository on top of a key-value store, with the same semantics as the JSON-file repository:
 * revisions, conflicts, rolling backups and a backup on remove. Used for the hosted (browser-only) app,
 * where each visitor's data stays in their own browser.
 */
export class KeyValueRepository implements Repository {
  constructor(
    private readonly store: KeyValueStore,
    private readonly clock: Clock,
    private readonly lock: ExclusiveLock = inProcessLock(),
    private readonly keepBackups = 10,
  ) {}

  async read<T>(key: DocKey): Promise<Envelope<T> | null> {
    validateKey(key);
    return (await this.load(docKey(key))) as Envelope<T> | null;
  }

  async write<T>(key: DocKey, data: T, opts: WriteOptions): Promise<Envelope<T>> {
    validateKey(key);
    return this.lock(async () => {
      const existing = await this.load(docKey(key));
      const currentRevision = existing ? existing.revision : null;
      if (opts.expectedRevision !== currentRevision) {
        throw new RevisionConflictError(
          `Expected revision ${String(opts.expectedRevision)} but the document is at ${String(currentRevision)}`,
          currentRevision,
        );
      }
      if (existing) await this.addBackup(key, existing);
      const next: Envelope<T> = {
        schemaVersion: opts.schemaVersion,
        revision: (existing?.revision ?? 0) + 1,
        updatedAt: this.clock.now(),
        data: structuredClone(data),
      };
      await this.store.set(docKey(key), next);
      return structuredClone(next);
    });
  }

  async list(collection: Collection): Promise<string[]> {
    if (!COLLECTIONS.includes(collection)) throw new RepositoryError('invalid-key', `Unknown collection: ${String(collection)}`);
    const prefix = `doc/${collection}/`;
    return (await this.store.keys(prefix)).map((k) => k.slice(prefix.length)).sort();
  }

  async remove(key: DocKey): Promise<void> {
    validateKey(key);
    await this.lock(async () => {
      const existing = await this.load(docKey(key));
      if (!existing) return;
      await this.addBackup(key, existing);
      await this.store.delete(docKey(key));
    });
  }

  async listBackups(key: DocKey): Promise<string[]> {
    validateKey(key);
    const prefix = backupPrefix(key);
    return (await this.store.keys(prefix)).map((k) => k.slice(prefix.length)).sort().reverse();
  }

  async readBackup<T>(key: DocKey, backupId: string): Promise<Envelope<T> | null> {
    validateKey(key);
    validateBackupId(backupId);
    return (await this.load(backupPrefix(key) + backupId)) as Envelope<T> | null;
  }

  /** Null when absent; corrupt-document when the stored value is not an envelope. */
  private async load(storeKey: string): Promise<Envelope<unknown> | null> {
    const value = await this.store.get(storeKey);
    if (value === undefined || value === null) return null;
    if (!isEnvelope(value)) {
      throw new RepositoryError('corrupt-document', `The saved ${storeKey} does not have the expected document format.`);
    }
    return structuredClone(value);
  }

  private async addBackup(key: DocKey, doc: Envelope<unknown>): Promise<void> {
    const prefix = backupPrefix(key);
    await this.store.set(prefix + backupIdFor(doc.revision), doc);
    const ids = (await this.store.keys(prefix)).sort().reverse();
    for (const old of ids.slice(this.keepBackups)) await this.store.delete(old);
  }
}

/** In-memory KeyValueStore for tests. */
export class MemoryKeyValueStore implements KeyValueStore {
  readonly map = new Map<string, unknown>();
  async get(key: string): Promise<unknown> {
    return structuredClone(this.map.get(key));
  }
  async set(key: string, value: unknown): Promise<void> {
    this.map.set(key, structuredClone(value));
  }
  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }
  async keys(prefix: string): Promise<string[]> {
    return [...this.map.keys()].filter((k) => k.startsWith(prefix));
  }
}
