// Local server: static files plus the API, the way Vercel serves them.
// Usage: DATABASE_URL=postgres://... npm run dev
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import app from '../api/index.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const vercel = JSON.parse(await readFile(join(ROOT, 'vercel.json'), 'utf8'));
const headers = Object.fromEntries(vercel.headers.find(h => h.source === '/(.*)').headers.map(h => [h.key, h.value]));

export const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
      const target = new URL('/api/index', url);
      target.searchParams.set('p', url.pathname.slice(5));
      const r = await app.fetch(new Request(target, { method: req.method, headers: req.headers, body }));
      res.writeHead(r.status, { ...headers, ...Object.fromEntries(r.headers) });
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    const path = normalize(url.pathname === '/' ? '/index.html' : url.pathname);
    if (/^\/(node_modules\/|api\/|\.)/.test(path)) throw new Error('hidden');
    const data = await readFile(join(ROOT, path));
    res.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(path)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404).end('Not found');
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8000;
  server.listen(port, () => console.log(`http://localhost:${port}`));
}
