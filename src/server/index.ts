import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { JsonFileRepository } from '../infra/json-file/JsonFileRepository';
import { createApiHandler } from './api';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const distDir = path.join(root, 'dist');
const dataDir = process.env.SEM_MAPPER_DATA_DIR ?? path.join(root, 'data');
const port = Number(process.env.PORT ?? 5180);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid PORT: ${String(process.env.PORT)}. Expected an integer between 1 and 65535.`);
}
const host = '127.0.0.1'; // localhost only: never exposed on the network
const isDev = process.argv.includes('--dev');
/** Rolling backups kept per document (the stored settings default is the same). */
const BACKUPS_KEPT = 10;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, allowedHosts: readonly string[]): void {
  const reqHost = req.headers.host ?? '';
  if (!allowedHosts.includes(reqHost)) {
    res.writeHead(403, SECURITY_HEADERS).end();
    return;
  }
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, SECURITY_HEADERS).end();
    return;
  }
  const url = new URL(req.url ?? '/', `http://${host}`);
  let rel: string;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, SECURITY_HEADERS).end();
    return;
  }
  let file = path.normalize(path.join(distDir, rel));
  if (file !== distDir && !file.startsWith(distDir + path.sep)) {
    res.writeHead(403, SECURITY_HEADERS).end();
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(distDir, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(503, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' }).end('No build found. Run "npm run build" first.');
    return;
  }
  res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
  if (method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(file);
  stream.on('error', (err) => {
    console.error(err);
    if (!res.headersSent) res.writeHead(500, SECURITY_HEADERS);
    res.end();
  });
  stream.pipe(res);
}

async function main(): Promise<void> {
  const repo = new JsonFileRepository(dataDir, {
    clock: { now: () => new Date().toISOString() },
    keepBackups: BACKUPS_KEPT,
  });
  const allowedHosts = [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`];
  const api = createApiHandler({
    repo,
    allowedHosts,
  });
  const vite = isDev ? await createViteServer({ root, server: { middlewareMode: true }, appType: 'spa' }) : null;

  const server = http.createServer((req, res) => {
    api(req, res)
      .then((handled) => {
        if (handled) return;
        if (vite) vite.middlewares(req, res);
        else serveStatic(req, res, allowedHosts);
      })
      .catch((err: unknown) => {
        console.error(err);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
  });

  server.listen(port, host, () => {
    console.log(`Sem Mapper ${isDev ? '(dev) ' : ''}running at http://localhost:${port}  (data: ${dataDir})`);
  });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
