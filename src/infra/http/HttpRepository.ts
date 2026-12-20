import {
  RepositoryError,
  RevisionConflictError,
  type Collection,
  type DocKey,
  type Envelope,
  type Repository,
  type RepositoryErrorCode,
  type WriteOptions,
  validateBackupId,
  validateCollection,
  validateKey,
} from '../../app/ports/Repository';

export interface HttpRepositoryOptions {
  /** Prefix for API paths. '' = same origin (the browser). Tests pass the server URL. */
  baseUrl?: string;
  /** Override fetch (tests add an Origin header here, as a browser would). */
  fetchFn?: typeof fetch;
}

/** Repository that talks to the local Node server's /api/docs endpoints. */
export class HttpRepository implements Repository {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(opts: HttpRepositoryOptions = {}) {
    this.baseUrl = opts.baseUrl ?? '';
    this.fetchFn = opts.fetchFn ?? ((...args) => fetch(...args));
  }

  async read<T>(key: DocKey): Promise<Envelope<T> | null> {
    const res = await this.request('GET', this.docPath(key));
    return (await this.json(res)) as Envelope<T> | null;
  }

  async write<T>(key: DocKey, data: T, opts: WriteOptions): Promise<Envelope<T>> {
    const res = await this.request('PUT', this.docPath(key), {
      data,
      expectedRevision: opts.expectedRevision,
      schemaVersion: opts.schemaVersion,
    });
    return (await this.json(res)) as Envelope<T>;
  }

  async list(collection: Collection): Promise<string[]> {
    validateCollection(collection);
    const res = await this.request('GET', `/api/docs/${encodeURIComponent(collection)}`);
    return ((await this.json(res)) as { ids: string[] }).ids;
  }

  async remove(key: DocKey): Promise<void> {
    await this.request('DELETE', this.docPath(key));
  }

  async listBackups(key: DocKey): Promise<string[]> {
    const res = await this.request('GET', `${this.docPath(key)}/backups`);
    return ((await this.json(res)) as { ids: string[] }).ids;
  }

  async readBackup<T>(key: DocKey, backupId: string): Promise<Envelope<T> | null> {
    validateBackupId(backupId);
    const res = await this.request('GET', `${this.docPath(key)}/backups/${encodeURIComponent(backupId)}`);
    return (await this.json(res)) as Envelope<T> | null;
  }

  private docPath(key: DocKey): string {
    validateKey(key); // fail fast, with the same rules as the server
    return `/api/docs/${encodeURIComponent(key.collection)}/${encodeURIComponent(key.id)}`;
  }

  private async request(method: string, path: string, body?: unknown): Promise<Response> {
    const res = await this.fetchFn(this.baseUrl + path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.ok) return res;
    let code: RepositoryErrorCode = 'bad-request';
    let message = `HTTP ${res.status}`;
    let currentRevision: number | null = null;
    try {
      const payload = (await res.json()) as { code?: RepositoryErrorCode; message?: string; currentRevision?: number | null };
      if (payload.code) code = payload.code;
      if (payload.message) message = payload.message;
      if (payload.currentRevision !== undefined) currentRevision = payload.currentRevision;
    } catch {
      /* non-JSON error body: keep the defaults */
    }
    if (code === 'revision-conflict') throw new RevisionConflictError(message, currentRevision);
    throw new RepositoryError(code, message);
  }

  private async json(res: Response): Promise<unknown> {
    return res.json();
  }
}
