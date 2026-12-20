// Storage port. Implementations: JsonFileRepository (server), HttpRepository (browser, local server), KeyValueRepository (browser, hosted), MemoryRepository (tests).

export type Collection = 'plan' | 'settings' | 'scenarios' | 'programmes';

export const COLLECTIONS: readonly Collection[] = ['plan', 'settings', 'scenarios', 'programmes'];

/** Collections with many documents, one file per id. The others are singletons. */
export const MULTI_COLLECTIONS: readonly Collection[] = ['scenarios', 'programmes'];

/** 'plan' and 'settings' are singletons and always use id 'main'. Scenarios and programmes use any valid id. */
export interface DocKey {
  collection: Collection;
  id: string;
}

export interface Envelope<T> {
  schemaVersion: number;
  /** Incremented on every write. Guards against two tabs overwriting each other. */
  revision: number;
  /** ISO timestamp supplied by the repository's Clock. */
  updatedAt: string;
  data: T;
}

export interface WriteOptions {
  /** Revision the caller last saw, or null when it expects the document not to exist yet. */
  expectedRevision: number | null;
  schemaVersion: number;
}

export interface Repository {
  read<T>(key: DocKey): Promise<Envelope<T> | null>;
  write<T>(key: DocKey, data: T, opts: WriteOptions): Promise<Envelope<T>>;
  list(collection: Collection): Promise<string[]>;
  /** Removes the document. The last version is kept as a backup first. */
  remove(key: DocKey): Promise<void>;
  /** Backup ids, newest first. */
  listBackups(key: DocKey): Promise<string[]>;
  readBackup<T>(key: DocKey, backupId: string): Promise<Envelope<T> | null>;
}

export type RepositoryErrorCode =
  | 'revision-conflict'
  | 'corrupt-document'
  | 'invalid-key'
  | 'not-found'
  | 'bad-request'
  | 'forbidden'
  | 'too-large'
  | 'unsupported-media-type';

export class RepositoryError extends Error {
  readonly code: RepositoryErrorCode;
  constructor(code: RepositoryErrorCode, message: string) {
    super(message);
    this.name = 'RepositoryError';
    this.code = code;
  }
}

export class RevisionConflictError extends RepositoryError {
  readonly currentRevision: number | null;
  constructor(message: string, currentRevision: number | null) {
    super('revision-conflict', message);
    this.name = 'RevisionConflictError';
    this.currentRevision = currentRevision;
  }
}

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const BACKUP_ID_RE = /^r\d{6}$/;

/** Throws RepositoryError('invalid-key') if the collection name is not valid. */
export function validateCollection(collection: Collection): void {
  if (!COLLECTIONS.includes(collection)) throw new RepositoryError('invalid-key', `Unknown collection: ${String(collection)}`);
}

/** Throws RepositoryError('invalid-key') unless the key is safe to map to a file or map entry. */
export function validateKey(key: DocKey): void {
  validateCollection(key.collection);
  if (typeof key.id !== 'string' || !ID_RE.test(key.id)) throw new RepositoryError('invalid-key', `Invalid document id: ${String(key.id)}`);
  if (!MULTI_COLLECTIONS.includes(key.collection) && key.id !== 'main') {
    throw new RepositoryError('invalid-key', `Collection '${key.collection}' only has the document 'main'`);
  }
}

export function validateBackupId(id: string): void {
  if (typeof id !== 'string' || !BACKUP_ID_RE.test(id)) throw new RepositoryError('invalid-key', `Invalid backup id: ${String(id)}`);
}

export function backupIdFor(revision: number): string {
  return `r${String(revision).padStart(6, '0')}`;
}

export function isEnvelope(value: unknown): value is Envelope<unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    Number.isInteger(v.schemaVersion) &&
    Number.isInteger(v.revision) &&
    (v.revision as number) >= 1 &&
    typeof v.updatedAt === 'string' &&
    'data' in v
  );
}
