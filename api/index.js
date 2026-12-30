// Vercel entry. vercel.json sends every /api/... request here with the original path in __path.
import { createClient } from '@libsql/client/http';
import worker from '../src/worker.js';
import { tursoDb } from '../src/turso.js';

let db;
export async function handle(req, database) {
  const { TURSO_DATABASE_URL: dbUrl, TURSO_AUTH_TOKEN: authToken, SETUP_CODE } = process.env;
  if (!database && !db) {
    if (!dbUrl) return Response.json({ error: 'The booking database isn’t connected yet. Please call 250-478-4222.' }, { status: 503 });
    db = tursoDb(createClient({ url: dbUrl.replace(/^libsql:/, 'https:'), authToken }));
  }
  const url = new URL(req.url), path = url.searchParams.get('__path');
  if (path !== null) { url.pathname = '/api/' + path; url.searchParams.delete('__path'); }
  url.host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? url.host;
  url.protocol = req.headers.get('x-forwarded-proto') ?? url.protocol;

  const headers = new Headers(req.headers);
  // Visitors could send this header themselves, so always replace it with the address Vercel saw.
  headers.set('cf-connecting-ip', req.headers.get('x-real-ip') ?? 'unknown');
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return worker.fetch(new Request(url, { method: req.method, headers, body: hasBody ? await req.text() : undefined }), { DB: database ?? db, SETUP_CODE });
}
const route = req => handle(req);
export { route as GET, route as POST, route as PUT, route as PATCH, route as DELETE };
