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
const host = '127.0.0.1'; // localhost only: never exposed on the network
const isDev = process.argv.includes('--dev');
/** Rolling backups kept per document (the stored settings default is the same). */
const BACKUPS_KEPT = 10;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
};

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = new URL(req.url ?? '/', `http://${host}`);
  let rel: string;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  let file = path.normalize(path.join(distDir, rel));
  if (file !== distDir && !file.startsWith(distDir + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(distDir, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(503, { 'Content-Type': 'text/plain' }).end('No build found. Run "npm run build" first.');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

async function main(): Promise<void> {
  const repo = new JsonFileRepository(dataDir, {
    clock: { now: () => new Date().toISOString() },
    keepBackups: BACKUPS_KEPT,
  });
  const api = createApiHandler({
    repo,
    allowedHosts: [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`],
  });
  const vite = isDev ? await createViteServer({ root, server: { middlewareMode: true }, appType: 'spa' }) : null;

  const server = http.createServer((req, res) => {
    api(req, res)
      .then((handled) => {
        if (handled) return;
        if (vite) vite.middlewares(req, res);
        else serveStatic(req, res);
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
