// Emails and backups, using a throwaway database file and stand-ins for Cloudflare's email and KV.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import backupWorker from '../src/backup-worker.js';
import worker from '../src/worker.js';
import { tursoDb } from '../src/turso.js';
import { addDays, shopNow, weekday } from '../src/slots.js';
import { clock12, longDate } from '../src/mail.js';
import { restoreSql } from '../scripts/restore.js';

const client = createClient({ url: 'file:' + join(mkdtempSync(join(tmpdir(), 'shop-')), 'a.db') });
let sent = [], jobs = [], broken = false;
const store = new Map();
const env = {
  DB: tursoDb(client), SETUP_CODE: 'local-test-code-123', FROM_EMAIL: 'bookings@example.com', SHOP_EMAIL: 'shop@example.com', CUSTOMER_EMAILS: 'on',
  EMAIL: { send: async m => { if (broken) throw new Error('down'); sent.push(m); } },
  BACKUPS: {
    put: async (k, v, o) => void store.set(k, { v, ...o }),
    list: async () => ({ keys: [...store].sort(([a], [b]) => a < b ? -1 : 1).map(([name, x]) => ({ name, metadata: x.metadata })) }),
  },
};
let ip = 0, jar = '';
const call = async (method, path, data, headers = {}, e = env) => {
  sent = []; jobs = [];
  const r = await worker.fetch(new Request('https://shop.example' + path, { method, headers: { 'cf-connecting-ip': 'ip' + ++ip, cookie: jar, ...(data && { 'content-type': 'application/json' }), ...headers }, body: data && JSON.stringify(data) }), e, { waitUntil: p => jobs.push(p) });
  await Promise.all(jobs);
  jar = r.headers.get('set-cookie')?.split(';')[0] ?? jar;
  return { status: r.status, b: await r.json() };
};
let day = addDays(shopNow().date, 7); while (weekday(day) !== 2) day = addDays(day, 1);
const person = x => ({ service: 'brakes', date: day, start: 600, name: 'Buy pills http://spam.example', phone: '250-555-0101', email: 'pat@example.com', year: '2015', make: 'Honda', model: 'Civic', issue: "It's squealing", ...x });

test('dates and times read naturally', () => {
  assert.equal(longDate('2027-01-05'), 'Tuesday, January 5');
  assert.deepEqual([0, 480, 720, 990].map(clock12), ['12:00 a.m.', '8:00 a.m.', '12:00 p.m.', '4:30 p.m.']);
});
let token;
test('a new booking emails the shop and the customer', async () => {
  const r = await call('POST', '/api/bookings', person());
  assert.equal(r.status, 201); token = r.b.token;
  const [shop, you] = sent;
  assert.equal(shop.to, 'shop@example.com'); assert.match(shop.subject, /^New booking: Brakes, Tuesday/);
  assert.match(shop.text, /250-555-0101/); assert.match(shop.text, /It's squealing/); assert.ok(!shop.text.includes(token));
  assert.equal(you.to, 'pat@example.com'); assert.ok(you.text.includes('https://shop.example/booking/#' + token));
  assert.ok(!/spam|squealing/.test(you.subject + you.text), 'customer email repeats nothing typed in the form');
});
test('moving emails both times; cancelling emails once', async () => {
  const h = { 'x-booking': token };
  assert.equal((await call('POST', '/api/booking/move', { date: day, start: 660 }, h)).status, 200);
  assert.match(sent[0].text, /11:00 a\.m\.\nIt was: .*10:00 a\.m\./); assert.equal(sent.length, 2);
  await call('POST', '/api/booking/cancel', {}, h);
  assert.deepEqual(sent.map(m => m.subject.split(':')[0]), ['Booking cancelled', 'Your booking is cancelled']);
  assert.equal((await call('POST', '/api/booking/cancel', {}, h)).status, 409); assert.equal(sent.length, 0);
});
test('bookings still work when email is off or failing', async () => {
  const { EMAIL, ...off } = env;
  assert.equal((await call('POST', '/api/bookings', person({ start: 480 }), {}, off)).status, 201);
  const log = console.error; console.error = () => {}; broken = true;
  assert.equal((await call('POST', '/api/bookings', person({ start: 720 }))).status, 201);
  broken = false; console.error = log;
  const r = await call('POST', '/api/bookings', person({ start: 780, email: '' }), {}, { ...env, CUSTOMER_EMAILS: undefined });
  assert.equal(r.status, 201); assert.deepEqual(sent.map(m => m.to), ['shop@example.com']);
});
test('the weekly backup can be restored into an empty database', async () => {
  assert.equal((await call('GET', '/api/owner/backup')).status, 401);
  await call('POST', '/api/owner/setup', { code: 'local-test-code-123', password: 'long-enough-pw' });
  assert.deepEqual((await call('GET', '/api/owner/backup')).b, { on: true, last: null });
  await client.execute("ALTER TABLE bookings ADD COLUMN paid_by TEXT NOT NULL DEFAULT ''");
  await backupWorker.scheduled({ scheduledTime: Date.parse('2027-01-04T10:17:00Z') }, env);
  const { v, expirationTtl } = store.get('bookings-2027-01-04.json');
  assert.equal(expirationTtl, 91 * 86400); assert.ok(!v.includes('password'));
  assert.deepEqual((await call('GET', '/api/owner/backup')).b.last, { date: '2027-01-04', count: 4 });

  const empty = createClient({ url: 'file:' + join(mkdtempSync(join(tmpdir(), 'shop-')), 'b.db') });
  for (const t of (await client.execute(`SELECT sql FROM sqlite_master WHERE type='table' AND name IN ('bookings','kv')`)).rows) await empty.execute(t.sql.replace(`, paid_by TEXT NOT NULL DEFAULT ''`, ""));
  const sql = restoreSql(JSON.parse(v));
  await empty.executeMultiple(sql); await empty.executeMultiple(sql); // twice is harmless
  const all = async c => (await c.execute('SELECT * FROM bookings ORDER BY id')).rows.map(r => { const { paid_by, ...x } = r; return x; });
  assert.deepEqual(await all(empty), await all(client));
  assert.throws(() => restoreSql({ ...JSON.parse(v), count: 9 }));
});
