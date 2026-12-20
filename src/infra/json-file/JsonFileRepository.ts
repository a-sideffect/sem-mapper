import fs from 'node:fs/promises';
import path from 'node:path';
import type { Clock } from '../../app/ports/Clock';
import {
  MULTI_COLLECTIONS,
  RepositoryError,
  RevisionConflictError,
  backupIdFor,
  isEnvelope,
  validateBackupId,
  validateCollection,
  validateKey,
  type Collection,
  type DocKey,
  type Envelope,
  type Repository,
  type WriteOptions,
} from '../../app/ports/Repository';

export interface JsonFileRepositoryOptions {
  clock: Clock;
  /** How many previous versions to keep per document. */
  keepBackups?: number;
}

/**
 * Repository backed by JSON files in a data directory:
 *   <dir>/plan.json  <dir>/settings.json  <dir>/scenarios/<id>.json  <dir>/programmes/<id>.json
 *   <dir>/backups/<collection>/<id>/r000012.json   (previous versions, named by their revision)
 *
 * Writes are atomic (temp file in the same directory, fsync, rename) and serialised per document.
 * Before every overwrite the previous version is copied into backups/ and old backups are pruned.
 */
export class JsonFileRepository implements Repository {
  private readonly clock: Clock;
  private readonly keep: number;
  private readonly locks = new Map<string, Promise<unknown>>();
  private tmpCounter = 0;

  constructor(
    private readonly dataDir: string,
    opts: JsonFileRepositoryOptions,
  ) {
    this.clock = opts.clock;
    this.keep = Math.max(1, opts.keepBackups ?? 10);
  }

  // ---- paths --------------------------------------------------------------------------------------------

  private fileFor(key: DocKey): string {
    return MULTI_COLLECTIONS.includes(key.collection)
      ? path.join(this.dataDir, key.collection, `${key.id}.json`)
      : path.join(this.dataDir, `${key.collection}.json`);
  }

  private backupDirFor(key: DocKey): string {
    return path.join(this.dataDir, 'backups', key.collection, key.id);
  }

  // ---- Repository ---------------------------------------------------------------------------------------

  async read<T>(key: DocKey): Promise<Envelope<T> | null> {
    validateKey(key);
    const loaded = await this.readFile(this.fileFor(key));
    return loaded ? (loaded.envelope as Envelope<T>) : null;
  }

  async write<T>(key: DocKey, data: T, opts: WriteOptions): Promise<Envelope<T>> {
    validateKey(key);
    const file = this.fileFor(key);
    return this.withLock(file, async () => {
      const existing = await this.readFile(file);
      const currentRevision = existing ? existing.envelope.revision : null;
      if (opts.expectedRevision !== currentRevision) {
        throw new RevisionConflictError(
          `Expected revision ${String(opts.expectedRevision)} but the document is at ${String(currentRevision)}`,
          currentRevision,
        );
      }
      const next: Envelope<T> = {
        schemaVersion: opts.schemaVersion,
        revision: (existing?.envelope.revision ?? 0) + 1,
        updatedAt: this.clock.now(),
        data,
      };
      const text = JSON.stringify(next, null, 2) + '\n'; // serialise first: unserialisable data must not touch disk
      if (existing) await this.saveBackup(key, existing);
      await this.atomicWrite(file, text);
      return next;
    });
  }

  async list(collection: Collection): Promise<string[]> {
    validateCollection(collection);
    if (!MULTI_COLLECTIONS.includes(collection)) {
      const key: DocKey = { collection, id: 'main' };
      return (await this.exists(this.fileFor(key))) ? ['main'] : [];
    }
    try {
      const names = await fs.readdir(path.join(this.dataDir, collection));
      return names
        .filter((n) => n.endsWith('.json'))
        .map((n) => n.slice(0, -'.json'.length))
        .sort();
    } catch (err) {
      if (isErrno(err, 'ENOENT')) return [];
      throw err;
    }
  }

  async remove(key: DocKey): Promise<void> {
    validateKey(key);
    const file = this.fileFor(key);
    await this.withLock(file, async () => {
      const existing = await this.readFile(file);
      if (!existing) return;
      await this.saveBackup(key, existing); // the last version stays recoverable
      await fs.unlink(file);
    });
  }

  async listBackups(key: DocKey): Promise<string[]> {
    validateKey(key);
    try {
      const names = await fs.readdir(this.backupDirFor(key));
      return names
        .filter((n) => /^r\d{6}\.json$/.test(n))
        .map((n) => n.slice(0, -'.json'.length))
        .sort()
        .reverse();
    } catch (err) {
      if (isErrno(err, 'ENOENT')) return [];
      throw err;
    }
  }

  async readBackup<T>(key: DocKey, backupId: string): Promise<Envelope<T> | null> {
    validateKey(key);
    validateBackupId(backupId);
    const loaded = await this.readFile(path.join(this.backupDirFor(key), `${backupId}.json`));
    return loaded ? (loaded.envelope as Envelope<T>) : null;
  }

  // ---- internals ----------------------------------------------------------------------------------------

  /** Runs `task` after any earlier task on the same file finishes. */
  private withLock<R>(file: string, task: () => Promise<R>): Promise<R> {
    const previous = this.locks.get(file) ?? Promise.resolve();
    const run = previous.then(task, task);
    const tail = run.catch(() => undefined);
    this.locks.set(file, tail);
    void tail.then(() => {
      if (this.locks.get(file) === tail) this.locks.delete(file);
    });
    return run;
  }

  private async exists(file: string): Promise<boolean> {
    try {
      await fs.access(file);
      return true;
    } catch {
      return false;
    }
  }

  /** Returns null when the file does not exist; throws RepositoryError('corrupt-document') when it is unreadable. */
  private async readFile(file: string): Promise<{ envelope: Envelope<unknown>; raw: string } | null> {
    let raw: string;
    try {
      raw = await fs.readFile(file, 'utf8');
    } catch (err) {
      if (isErrno(err, 'ENOENT')) return null;
      throw err;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new RepositoryError('corrupt-document', `${file} is not valid JSON. Restore it from the backups folder.`);
    }
    if (!isEnvelope(parsed)) {
      throw new RepositoryError('corrupt-document', `${file} does not have the expected document format.`);
    }
    return { envelope: parsed, raw };
  }

  private async saveBackup(key: DocKey, existing: { envelope: Envelope<unknown>; raw: string }): Promise<void> {
    const dir = this.backupDirFor(key);
    await this.atomicWrite(path.join(dir, `${backupIdFor(existing.envelope.revision)}.json`), existing.raw);
    const ids = await this.listBackups(key);
    for (const old of ids.slice(this.keep)) {
      await fs.unlink(path.join(dir, `${old}.json`)).catch(() => undefined);
    }
  }

  /** Write to a temp file in the same directory, flush to disk, then rename over the target. */
  private async atomicWrite(file: string, text: string): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${this.tmpCounter++}.tmp`;
    try {
      const handle = await fs.open(tmp, 'w');
      try {
        await handle.writeFile(text, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await renameWithRetry(tmp, file);
    } catch (err) {
      await fs.unlink(tmp).catch(() => undefined);
      throw err;
    }
  }
}

function isErrno(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === code;
}

/** On Windows a rename can briefly fail (EPERM/EBUSY/EACCES) while antivirus or an indexer holds the target. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  const transient = ['EPERM', 'EBUSY', 'EACCES'];
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (attempt >= 6 || !transient.includes(code)) throw err;
      await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)));
    }
  }
}
