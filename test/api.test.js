// Needs a fresh local server: npm run dev, with SETUP_CODE=local-test-code-123 in .dev.vars
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, shopNow, weekday } from '../src/slots.js';

const BASE = process.env.BASE ?? 'http://localhost:8787';
let jar = '';
const call = async (method, path, data, headers = {}) => {
  const r = await fetch(BASE + path, { signal: AbortSignal.timeout(10000), method, headers: { ...(data ? { 'content-type': 'application/json' } : {}), cookie: jar, ...headers }, body: data && JSON.stringify(data) });
  const c = r.headers.get('set-cookie'); if (c) jar = c.split(';')[0];
  const t = await r.text(); let b; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, b };
};
const today = shopNow().date;
let day = addDays(today, 7); while (weekday(day) !== 2) day = addDays(day, 1);
const person = (n, x) => ({ service: 'brakes', date: day, start: 600, name: 'Test ' + n, phone: '250-555-01' + String(n).padStart(2, '0'), year: '2015', make: 'Honda', model: 'Civic', ...x });

test('owner pages are closed to everyone else', async () => {
  for (const p of ['bookings', 'customers', 'settings', 'news', 'stats', 'export.csv']) assert.equal((await call('GET', '/api/owner/' + p)).status, 401);
  assert.equal((await call('POST', '/api/owner/setup', { code: 'wrong', password: 'long-enough-pw' })).status, 403);
  assert.equal((await call('POST', '/api/owner/setup', { code: 'local-test-code-123', password: 'short' })).status, 400);
  assert.equal((await call('POST', '/api/owner/setup', { code: 'local-test-code-123', password: 'long-enough-pw' })).status, 200);
  assert.equal((await call('POST', '/api/owner/login', { password: 'nope-nope-nope' })).status, 403);
  assert.equal((await call('GET', '/api/owner/bookings')).status, 200);
  assert.equal((await call('POST', '/api/owner/news/clear', {}, { origin: 'https://evil.example' })).status, 403);
});

let token, id;
test('six people press Book at once: exactly one gets the slot', async () => {
  const r = await Promise.all(Array.from({ length: 6 }, (_, i) => call('POST', '/api/bookings', person(i), { 'cf-connecting-ip': '10.0.0.' + i })));
  assert.deepEqual(r.map(x => x.status).sort(), [201, 409, 409, 409, 409, 409]);
  token = r.find(x => x.status === 201).b.token;
  const free = (await call('GET', `/api/slots?service=brakes&from=${day}&days=1`)).b.days[0].slots;
  assert.ok(!free.includes(570) && !free.includes(600) && !free.includes(630) && free.includes(660));
});
test('bad bookings are refused', async () => {
  for (const x of [{ start: 605 }, { start: 990 }, { date: today }, { date: '2020-01-01' }]) assert.equal((await call('POST', '/api/bookings', person(9, x))).status, 409);
  for (const x of [{ name: '' }, { phone: '12' }, { model: '' }, { service: 'x' }, { hp_check: 'spam' }, { email: 'a@b' }]) assert.equal((await call('POST', '/api/bookings', person(9, x))).status, 400);
});
test('a customer sees and moves only their own booking', async () => {
  const h = { 'x-booking': token };
  const b = (await call('GET', '/api/booking', null, h)).b;
  assert.equal(b.start, 600); assert.ok(b.canChange); assert.ok(!('shop_notes' in b) && !('phone' in b));
  assert.equal((await call('GET', '/api/booking', null, { 'x-booking': 'a'.repeat(40) })).status, 404);
  assert.equal((await call('POST', '/api/booking/move', { date: day, start: 630 }, h)).status, 200);
  assert.equal((await call('GET', '/api/booking', null, h)).b.start, 630);
});
test('owner sees everything, edits, is warned about clashes and can overrule them', async () => {
  const l = (await call('GET', `/api/owner/bookings?from=${day}&to=${day}`)).b.bookings;
  assert.equal(l.length, 1); id = l[0].id; assert.ok(!('token' in l[0])); assert.equal(l[0].news, 'new');
  assert.equal((await call('POST', '/api/owner/bookings', person(20, { start: 640 }))).status, 409);
  assert.equal((await call('POST', '/api/owner/bookings', person(20, { start: 640, force: true, make: '=1+1' }))).status, 201);
  assert.equal((await call('PATCH', '/api/owner/bookings/' + id, { start: 480, minutes: 120, shop_notes: 'pads ordered' })).b.booking.minutes, 120);
  assert.equal((await call('PATCH', '/api/owner/bookings/' + id, { date: addDays(day, 5) })).status, 409);
  assert.equal((await call('PATCH', '/api/owner/bookings/' + id, { status: 'in_shop' })).b.booking.status, 'in_shop');
  assert.equal((await call('POST', '/api/booking/cancel', {}, { 'x-booking': token })).status, 409);
  assert.equal((await call('GET', '/api/owner/bookings?q=250-555-0120')).b.bookings.length, 1);
  assert.equal((await call('GET', '/api/owner/bookings?q=%25')).b.bookings.length, 0);
  assert.equal((await call('GET', '/api/owner/customers?q=civic')).b.customers.length, 2);
  assert.match((await call('GET', '/api/owner/export.csv')).b, /"'=1\+1"/);
});
test('statistics count what happened, and each number opens the same bookings', async () => {
  const at = async () => (await call('GET', `/api/owner/stats?from=${day}&to=${day}`)).b.stats;
  let s = await at();
  assert.deepEqual([s.all, s.showed, s.moved_customer, s.moved_shop, s.drop], [2, 1, 1, 1, 2]);
  const c = await call('POST', '/api/bookings', person(30, { start: 900, stay: 'wait' }));
  await call('POST', '/api/booking/cancel', {}, { 'x-booking': c.b.token });
  assert.equal((await call('PATCH', '/api/owner/bookings/' + id, { status: 'done', paid_by: 'debit' })).b.booking.paid_by, 'debit');
  assert.equal((await call('PATCH', '/api/owner/bookings/' + id, { paid_by: 'gold' })).status, 400);
  s = await at();
  assert.deepEqual([s.all, s.done, s.paid_debit, s.paid_unset, s.cancelled, s.cancelled_customer, s.cancelled_shop, s.wait], [3, 1, 1, 0, 1, 1, 0, 0]);
  for (const k of Object.keys(s)) assert.equal((await call('GET', `/api/owner/bookings?from=${day}&to=${day}&stat=${k}`)).b.bookings.length, s[k], k);
  assert.equal((await call('GET', '/api/owner/bookings?stat=constructor')).status, 400);
  await call('PATCH', '/api/owner/bookings/' + id, { status: 'in_shop' }); // as it was
});
test('hours the owner sets change what customers can book', async () => {
  const { settings: s } = (await call('GET', '/api/owner/settings')).b;
  s.hours[2] = [660, 780]; s.special[addDays(day, 1)] = { note: 'Holiday', hours: null };
  const r = await call('PUT', '/api/owner/settings', s);
  assert.equal(r.status, 200); assert.equal(r.b.outside.length, 1);
  const d = (await call('GET', `/api/slots?service=brakes&from=${addDays(day, 7)}&days=1`)).b.days[0];
  assert.deepEqual(d.slots, [660, 690, 720]);
  assert.equal((await call('GET', `/api/slots?service=brakes&from=${addDays(day, 1)}&days=1`)).b.days[0].open, false);
  s.hours[2] = [720, 600]; assert.equal((await call('PUT', '/api/owner/settings', s)).status, 400);
});
test('delete, sign out, and password-guess limit', async () => {
  assert.equal((await call('DELETE', '/api/owner/bookings/' + id)).status, 200);
  assert.equal((await call('GET', '/api/booking', null, { 'x-booking': token })).status, 404);
  const old = jar; await call('POST', '/api/owner/logout', {}); jar = old;
  assert.equal((await call('GET', '/api/owner/bookings')).status, 401);
  let last; for (let i = 0; i < 10; i++) last = (await call('POST', '/api/owner/login', { password: 'guess' + i })).status;
  assert.equal(last, 429);
});
