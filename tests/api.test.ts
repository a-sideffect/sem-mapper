import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import { startApiServer } from './helpers/apiServer';

type Server = Awaited<ReturnType<typeof startApiServer>>;

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: unknown;
}

/** Raw request so tests control Host / Origin / Content-Type exactly (fetch would override some of them). */
function raw(
  server: Server,
  method: string,
  path: string,
  opts: { headers?: Record<string, string | undefined>; body?: string | Buffer } = {},
): Promise<Reply> {
  const url = new URL(server.baseUrl);
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(opts.headers ?? {})) if (v !== undefined) headers[k] = v;
    const req = http.request(
      { host: url.hostname, port: url.port, method, path, headers: { ...(opts.body ? { 'Content-Length': String(Buffer.byteLength(opts.body)) } : {}), ...headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body: unknown = text;
          try {
            body = text ? JSON.parse(text) : null;
          } catch {
            /* keep text */
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
        });
      },
    );
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

describe('API server safety and behaviour', () => {
  let s: Server;
  let origin: string;
  beforeEach(async () => {
    s = await startApiServer(3);
    origin = s.baseUrl;
  });
  afterEach(async () => {
    await s.stop();
  });

  const json = { 'Content-Type': 'application/json' };
  const put = (path: string, body: unknown, headers: Record<string, string | undefined> = {}) =>
    raw(s, 'PUT', path, { headers: { ...json, Origin: origin, ...headers }, body: JSON.stringify(body) });
  const valid = { data: { a: 1 }, expectedRevision: null, schemaVersion: 1 };

  it('answers the health check', async () => {
    expect(await raw(s, 'GET', '/api/health')).toMatchObject({ status: 200, body: { ok: true, app: 'sem-mapper' } });
  });

  it('sets defensive security headers on API responses', async () => {
    const r = await raw(s, 'GET', '/api/health');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['referrer-policy']).toBe('no-referrer');
  });

  it('round-trips a document and reports null for a missing one', async () => {
    expect(await raw(s, 'GET', '/api/docs/plan/main')).toMatchObject({ status: 200, body: null });
    const w = await put('/api/docs/plan/main', valid);
    expect(w.status).toBe(200);
    expect(w.body).toMatchObject({ revision: 1, data: { a: 1 } });
    expect(await raw(s, 'GET', '/api/docs/plan/main')).toMatchObject({ status: 200, body: { revision: 1 } });
    expect(await raw(s, 'GET', '/api/docs/plan')).toMatchObject({ status: 200, body: { ids: ['main'] } });
    const del = await raw(s, 'DELETE', '/api/docs/plan/main', { headers: { Origin: origin } });
    expect(del.status).toBe(204);
    expect(del.headers['x-content-type-options']).toBe('nosniff');
    expect(await raw(s, 'GET', '/api/docs/plan/main')).toMatchObject({ status: 200, body: null });
  });

  it('returns 409 with the current revision on a conflict', async () => {
    await put('/api/docs/plan/main', valid);
    const r = await put('/api/docs/plan/main', valid); // expectedRevision null but doc exists
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'revision-conflict', currentRevision: 1 });
  });

  it('rejects a Host header that is not localhost (DNS-rebinding guard)', async () => {
    const r = await raw(s, 'GET', '/api/docs/plan/main', { headers: { Host: 'evil.example.com' } });
    expect(r.status).toBe(403);
  });

  it('rejects writes with no Origin or a foreign Origin (cross-site write guard)', async () => {
    expect((await put('/api/docs/plan/main', valid, { Origin: undefined })).status).toBe(403);
    expect((await put('/api/docs/plan/main', valid, { Origin: 'http://evil.example.com' })).status).toBe(403);
    expect((await raw(s, 'DELETE', '/api/docs/plan/main')).status).toBe(403);
    expect((await raw(s, 'GET', '/api/docs/plan/main')).body).toBeNull(); // nothing was written
  });

  it('rejects a non-JSON content type, bad JSON, and a malformed body', async () => {
    const wrongType = await raw(s, 'PUT', '/api/docs/plan/main', {
      headers: { 'Content-Type': 'text/plain', Origin: origin },
      body: JSON.stringify(valid),
    });
    expect(wrongType.status).toBe(415);
    const badJson = await raw(s, 'PUT', '/api/docs/plan/main', { headers: { ...json, Origin: origin }, body: '{nope' });
    expect(badJson.status).toBe(400);
    for (const body of [
      {},
      { data: 1 },
      { data: 1, expectedRevision: 'x', schemaVersion: 1 },
      { data: 1, expectedRevision: null },
      { data: 1, expectedRevision: 0, schemaVersion: 1 },
      { data: 1, expectedRevision: -1, schemaVersion: 1 },
      { data: 1, expectedRevision: null, schemaVersion: 0 },
      { data: 1, expectedRevision: null, schemaVersion: -2 },
    ]) {
      expect((await put('/api/docs/plan/main', body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('rejects an oversized body', async () => {
    const big = JSON.stringify({ data: 'x'.repeat(6 * 1024 * 1024), expectedRevision: null, schemaVersion: 1 });
    const r = await raw(s, 'PUT', '/api/docs/plan/main', { headers: { ...json, Origin: origin }, body: big });
    expect(r.status).toBe(413);
  });

  it('rejects unknown collections and path-traversal ids', async () => {
    expect((await raw(s, 'GET', '/api/docs/secrets/main')).status).toBe(400);
    expect((await raw(s, 'GET', '/api/docs/scenarios/..%2F..%2Fpackage')).status).toBe(400);
    // URL parsing collapses a bare ".." segment into the parent path, so this never reaches a file: 404 is safe.
    expect((await raw(s, 'GET', '/api/docs/scenarios/%2e%2e')).status).toBe(404);
    expect((await put('/api/docs/scenarios/..%2Fx', valid)).status).toBe(400);
    expect((await raw(s, 'GET', '/api/docs/plan/other')).status).toBe(400);
    expect((await raw(s, 'GET', '/api/docs/plan/main/backups/..%2F..%2Fplan')).status).toBe(400);
  });

  it('serves backups and 404s on unknown routes', async () => {
    await put('/api/docs/scenarios/s1', valid);
    await put('/api/docs/scenarios/s1', { ...valid, data: { a: 2 }, expectedRevision: 1 });
    expect(await raw(s, 'GET', '/api/docs/scenarios/s1/backups')).toMatchObject({ status: 200, body: { ids: ['r000001'] } });
    expect(await raw(s, 'GET', '/api/docs/scenarios/s1/backups/r000001')).toMatchObject({ status: 200, body: { data: { a: 1 } } });
    expect(await raw(s, 'GET', '/api/docs/scenarios/s1/backups/r000009')).toMatchObject({ status: 200, body: null });
    expect((await raw(s, 'GET', '/api/nope')).status).toBe(404);
    expect((await raw(s, 'GET', '/api/docs')).status).toBe(404);
  });

  it('does not intercept non-API paths', async () => {
    expect((await raw(s, 'GET', '/index.html')).status).toBe(404); // test server's own fall-through, not the API
  });

  it('returns 400 on malformed URL encoding instead of 500', async () => {
    const r = await raw(s, 'GET', '/api/docs/%E0');
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ code: 'bad-request' });
  });
});
