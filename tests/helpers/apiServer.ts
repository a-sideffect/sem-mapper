import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { JsonFileRepository } from '../../src/infra/json-file/JsonFileRepository';
import { createApiHandler } from '../../src/server/api';
import type { Clock } from '../../src/app/ports/Clock';

let tick = 0;
const clock: Clock = { now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString() };

/** HttpRepository against the real API handler on a real socket, backed by a JsonFileRepository. */
export async function startApiServer(keep: number): Promise<{
  baseUrl: string;
  dir: string;
  inner: JsonFileRepository;
  stop(): Promise<void>;
}> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sem-mapper-api-'));
  const inner = new JsonFileRepository(dir, { clock, keepBackups: keep });
  const allowedHosts: string[] = [];
  const api = createApiHandler({ repo: inner, allowedHosts });
  const server = http.createServer((req, res) => {
    void api(req, res).then((handled) => {
      if (!handled) res.writeHead(404).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  allowedHosts.push(`127.0.0.1:${port}`);
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    dir,
    inner,
    stop: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

