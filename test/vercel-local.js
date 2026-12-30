// Runs the Vercel version on this computer with a throwaway database in memory.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createClient } from '@libsql/client';
import { handle } from '../api/index.js';
import { tursoDb } from '../src/turso.js';

process.env.SETUP_CODE ??= 'local-test-code-123';
const port = +(process.env.PORT ?? 3000), db = tursoDb(createClient({ url: process.env.DB_FILE ?? 'file::memory:?cache=shared' }));
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2' };
createServer(async (q, s) => {
  const url = new URL(q.url, `http://localhost:${port}`);
  if (url.pathname.startsWith('/api/')) {
    url.searchParams.set('__path', url.pathname.slice(5)); url.pathname = '/api'; // what the vercel.json rewrite does
    const parts = []; for await (const c of q) parts.push(c);
    const r = await handle(new Request(url, { method: q.method, headers: q.headers, body: parts.length ? Buffer.concat(parts) : undefined }), db);
    s.writeHead(r.status, Object.fromEntries(r.headers)); return s.end(Buffer.from(await r.arrayBuffer()));
  }
  const file = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
  try { const b = await readFile(new URL('../public' + file, import.meta.url)); s.writeHead(200, { 'content-type': TYPES[file.split('.').pop()] ?? 'text/plain' }); s.end(b); }
  catch { s.writeHead(404); s.end('Not found'); }
}).listen(port, () => console.log(`http://localhost:${port}`));
