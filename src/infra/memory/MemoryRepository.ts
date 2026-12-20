import type { Clock } from '../../app/ports/Clock';
import {
  RevisionConflictError,
  backupIdFor,
  validateBackupId,
  validateCollection,
  validateKey,
  type Collection,
  type DocKey,
  type Envelope,
  type Repository,
  type WriteOptions,
} from '../../app/ports/Repository';

const k = (key: DocKey) => `${key.collection}/${key.id}`;

/** In-memory Repository for tests. Mirrors the JSON-file semantics (revisions, conflicts, rolling backups). */
export class MemoryRepository implements Repository {
  private docs = new Map<string, Envelope<unknown>>();
  private backups = new Map<string, Map<string, Envelope<unknown>>>();

  constructor(
    private readonly clock: Clock,
    private readonly keepBackups = 10,
  ) {}

  async read<T>(key: DocKey): Promise<Envelope<T> | null> {
    validateKey(key);
    const doc = this.docs.get(k(key));
    return doc ? (structuredClone(doc) as Envelope<T>) : null;
  }

  async write<T>(key: DocKey, data: T, opts: WriteOptions): Promise<Envelope<T>> {
    validateKey(key);
    const existing = this.docs.get(k(key));
    const currentRevision = existing ? existing.revision : null;
    if (opts.expectedRevision !== currentRevision) {
      throw new RevisionConflictError(
        `Expected revision ${String(opts.expectedRevision)} but the document is at ${String(currentRevision)}`,
        currentRevision,
      );
    }
    if (existing) this.addBackup(key, existing);
    const next: Envelope<T> = {
      schemaVersion: opts.schemaVersion,
      revision: (existing?.revision ?? 0) + 1,
      updatedAt: this.clock.now(),
      data: structuredClone(data),
    };
    this.docs.set(k(key), next);
    return structuredClone(next);
  }

  async list(collection: Collection): Promise<string[]> {
    validateCollection(collection);
    return [...this.docs.keys()]
      .filter((x) => x.startsWith(`${collection}/`))
      .map((x) => x.slice(collection.length + 1))
      .sort();
  }

  async remove(key: DocKey): Promise<void> {
    validateKey(key);
    const existing = this.docs.get(k(key));
    if (!existing) return;
    this.addBackup(key, existing);
    this.docs.delete(k(key));
  }

  async listBackups(key: DocKey): Promise<string[]> {
    validateKey(key);
    return [...(this.backups.get(k(key))?.keys() ?? [])].sort().reverse();
  }

  async readBackup<T>(key: DocKey, backupId: string): Promise<Envelope<T> | null> {
    validateKey(key);
    validateBackupId(backupId);
    const b = this.backups.get(k(key))?.get(backupId);
    return b ? (structuredClone(b) as Envelope<T>) : null;
  }

  private addBackup(key: DocKey, doc: Envelope<unknown>): void {
    let map = this.backups.get(k(key));
    if (!map) {
      map = new Map();
      this.backups.set(k(key), map);
    }
    map.set(backupIdFor(doc.revision), structuredClone(doc));
    const ids = [...map.keys()].sort().reverse();
    for (const old of ids.slice(this.keepBackups)) map.delete(old);
  }
}
