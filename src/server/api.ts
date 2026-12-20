import type http from 'node:http';
import {
  COLLECTIONS,
  RepositoryError,
  RevisionConflictError,
  type Collection,
  type Repository,
} from '../app/ports/Repository';

const MAX_BODY_BYTES = 5 * 1024 * 1024;

export interface ApiOptions {
  repo: Repository;
  /** Exact Host header values accepted, e.g. ['localhost:5180', '127.0.0.1:5180']. Blocks DNS-rebinding. */
  allowedHosts: readonly string[];
}

const STATUS: Record<string, number> = {
  'revision-conflict': 409,
  'corrupt-document': 500,
  'invalid-key': 400,
  'not-found': 404,
  'bad-request': 400,
  forbidden: 403,
  'too-large': 413,
  'unsupported-media-type': 415,
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function sendError(res: http.ServerResponse, err: unknown): void {
  if (err instanceof RevisionConflictError) {
    sendJson(res, 409, { code: err.code, message: err.message, currentRevision: err.currentRevision });
  } else if (err instanceof RepositoryError) {
    sendJson(res, STATUS[err.code] ?? 400, { code: err.code, message: err.message });
  } else {
    console.error(err);
    sendJson(res, 500, { code: 'internal', message: 'Internal server error' });
  }
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  let tooLarge = false;
  for await (const chunk of req) {
    if (tooLarge) continue;
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY_BYTES) {
      tooLarge = true;
      chunks.length = 0;
      continue;
    }
    chunks.push(buf);
  }
  if (tooLarge) throw new RepositoryError('too-large', 'Request body is too large');
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Handles /api/docs/... requests. Resolves true if the request was an API request (handled or rejected),
 * false if it should fall through to the static / Vite handler.
 *
 *   GET    /api/docs/:collection                       -> { ids }
 *   GET    /api/docs/:collection/:id                   -> envelope, or JSON null if the document does not exist
 *                                                         (not a 404, so a first run leaves no error in the browser console)
 *   PUT    /api/docs/:collection/:id                   body { data, expectedRevision, schemaVersion } -> envelope
 *   DELETE /api/docs/:collection/:id                   -> 204
 *   GET    /api/docs/:collection/:id/backups           -> { ids }
 *   GET    /api/docs/:collection/:id/backups/:backupId -> envelope, or null
 */
export function createApiHandler(opts: ApiOptions) {
  const { repo, allowedHosts } = opts;

  return async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<boolean> {
    const rawUrl = req.url ?? '/';
    if (!rawUrl.startsWith('/api/')) return false;

    try {
      const host = req.headers.host ?? '';
      if (!allowedHosts.includes(host)) throw new RepositoryError('forbidden', 'Host not allowed');

      const url = new URL(rawUrl, `http://${host}`);
      const method = req.method ?? 'GET';

      if (url.pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, { ok: true, app: 'sem-mapper' });
        return true;
      }

      if (method !== 'GET') {
        // A web page on another origin must not be able to write to local data through the user's browser.
        const origin = req.headers.origin;
        if (origin !== `http://${host}`) throw new RepositoryError('forbidden', 'Cross-origin write rejected');
      }

      let parts: string[];
      try {
        parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent); // ['api','docs',...]
      } catch {
        throw new RepositoryError('bad-request', 'Malformed URL encoding');
      }
      if (parts[0] !== 'api' || parts[1] !== 'docs') {
        sendJson(res, 404, { code: 'not-found', message: 'Not found' });
        return true;
      }
      const collection = parts[2] as Collection | undefined;
      const id = parts[3];

      if (collection === undefined) {
        sendJson(res, 404, { code: 'not-found', message: 'Not found' });
        return true;
      }
      if (!COLLECTIONS.includes(collection)) throw new RepositoryError('invalid-key', `Unknown collection: ${collection}`);

      if (id === undefined) {
        if (method !== 'GET') return notAllowed(res);
        sendJson(res, 200, { ids: await repo.list(collection) });
        return true;
      }
      const key = { collection, id };

      if (parts.length === 4) {
        if (method === 'GET') {
          sendJson(res, 200, await repo.read(key)); // JSON null when the document does not exist
          return true;
        }
        if (method === 'PUT') {
          if (!(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
            throw new RepositoryError('unsupported-media-type', 'Content-Type must be application/json');
          }
          let body: unknown;
          try {
            body = JSON.parse(await readBody(req));
          } catch (err) {
            if (err instanceof RepositoryError) throw err;
            throw new RepositoryError('bad-request', 'Body is not valid JSON');
          }
          const b = body as { data?: unknown; expectedRevision?: unknown; schemaVersion?: unknown };
          const er = b?.expectedRevision;
          if (
            typeof body !== 'object' ||
            body === null ||
            !('data' in body) ||
            !(er === null || (Number.isInteger(er) && (er as number) >= 1)) ||
            !(Number.isInteger(b.schemaVersion) && (b.schemaVersion as number) >= 1)
          ) {
            throw new RepositoryError('bad-request', 'Body must be { data, expectedRevision, schemaVersion }');
          }
          const doc = await repo.write(key, b.data, {
            expectedRevision: er as number | null,
            schemaVersion: b.schemaVersion as number,
          });
          sendJson(res, 200, doc);
          return true;
        }
        if (method === 'DELETE') {
          await repo.remove(key);
          res.writeHead(204, SECURITY_HEADERS).end();
          return true;
        }
        return notAllowed(res);
      }

      if (parts[4] === 'backups' && method === 'GET') {
        if (parts.length === 5) {
          sendJson(res, 200, { ids: await repo.listBackups(key) });
          return true;
        }
        if (parts.length === 6) {
          sendJson(res, 200, await repo.readBackup(key, parts[5] as string)); // null when missing
          return true;
        }
      }

      sendJson(res, 404, { code: 'not-found', message: 'Not found' });
      return true;
    } catch (err) {
      sendError(res, err);
      return true;
    }
  };
}

function notAllowed(res: http.ServerResponse): boolean {
  sendJson(res, 405, { code: 'bad-request', message: 'Method not allowed' });
  return true;
}
