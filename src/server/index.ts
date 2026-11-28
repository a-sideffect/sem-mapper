import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const distDir = path.join(root, 'dist');
const port = Number(process.env.PORT ?? 5180);
const host = '127.0.0.1'; // localhost only: never exposed on the network
const isDev = process.argv.includes('--dev');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
};

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

/** API routes. Returns true if the request was handled. */
function handleApi(req: http.IncomingMessage, res: http.ServerResponse): boolean {
  const url = new URL(req.url ?? '/', `http://${host}`);
  if (!url.pathname.startsWith('/api/')) return false;
  if (url.pathname === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, app: 'sem-mapper' });
    return true;
  }
  sendJson(res, 404, { error: 'Not found' });
  return true;
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = new URL(req.url ?? '/', `http://${host}`);
  const rel = decodeURIComponent(url.pathname);
  let file = path.normalize(path.join(distDir, rel));
  if (!file.startsWith(distDir)) {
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
  const vite = isDev ? await createViteServer({ root, server: { middlewareMode: true }, appType: 'spa' }) : null;

  const server = http.createServer((req, res) => {
    if (handleApi(req, res)) return;
    if (vite) vite.middlewares(req, res);
    else serveStatic(req, res);
  });

  server.listen(port, host, () => {
    console.log(`Sem Mapper ${isDev ? '(dev) ' : ''}running at http://localhost:${port}`);
  });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
