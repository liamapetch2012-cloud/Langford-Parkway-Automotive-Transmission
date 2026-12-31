import { DEFAULTS, addDays, freeSlots, hoursOn, shopNow, shopOpen, validDate } from './slots.js';

const STATUSES = ['booked', 'in_shop', 'done', 'no_show', 'cancelled'];
const PAID = ['', 'credit', 'debit', 'tap', 'other'];
const TAKES_ROOM = `status NOT IN ('cancelled','no_show')`;
const SESSION_DAYS = 14;

class Oops extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
const fail = (status, message, code) => { throw new Oops(status, message, code); };
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
});

/* ---------- database ---------- */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT UNIQUE NOT NULL, token TEXT UNIQUE,
    source TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'booked', news TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL, start INTEGER NOT NULL, minutes INTEGER NOT NULL,
    service TEXT NOT NULL, service_name TEXT NOT NULL,
    name TEXT NOT NULL, phone TEXT NOT NULL, phone_key TEXT NOT NULL, email TEXT NOT NULL DEFAULT '',
    year TEXT NOT NULL DEFAULT '', make TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',
    plate TEXT NOT NULL DEFAULT '', mileage TEXT NOT NULL DEFAULT '',
    stay TEXT NOT NULL DEFAULT 'drop', issue TEXT NOT NULL DEFAULT '', shop_notes TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS bookings_date ON bookings(date, start)`,
  `CREATE INDEX IF NOT EXISTS bookings_phone ON bookings(phone_key)`,
  `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS hits (k TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS hits_k ON hits(k, at)`,
];
let ready;
// Added after launch, so databases made earlier get them the next time the site starts.
const ADDED = {
  paid_by: `TEXT NOT NULL DEFAULT ''`, cancelled_by: `TEXT NOT NULL DEFAULT ''`, // '', 'customer' or 'shop'
  moves_customer: 'INTEGER NOT NULL DEFAULT 0', moves_shop: 'INTEGER NOT NULL DEFAULT 0',
};
async function setUp(db) {
  await db.batch(SCHEMA.map(q => db.prepare(q)));
  const columns = async () => (await db.prepare('PRAGMA table_info(bookings)').all()).results.map(c => c.name);
  const have = await columns();
  for (const [name, type] of Object.entries(ADDED)) {
    if (have.includes(name)) continue;
    try { await db.prepare(`ALTER TABLE bookings ADD COLUMN ${name} ${type}`).run(); }
    catch (e) { if (!(await columns()).includes(name)) throw e; } // another visit may have added it first
  }
}
const prepare = db => ready ??= setUp(db).catch(e => { ready = undefined; throw e; });

const kvGet = async (db, k) => (await db.prepare('SELECT v FROM kv WHERE k=?').bind(k).first())?.v;
const kvPut = (db, k, v) => db.prepare('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').bind(k, v);
const getSettings = async db => ({ ...structuredClone(DEFAULTS), ...JSON.parse(await kvGet(db, 'settings') ?? '{}') });

// Counts this attempt, then refuses if there were too many in the window.
async function limit(db, key, max, seconds) {
  const now = Date.now();
  const r = await db.batch([
    db.prepare('DELETE FROM hits WHERE at < ?').bind(now - 864e5),
    db.prepare('INSERT INTO hits(k,at) VALUES(?,?)').bind(key, now),
    db.prepare('SELECT COUNT(*) n FROM hits WHERE k=? AND at>?').bind(key, now - seconds * 1000),
  ]);
  if (r[2].results[0].n > max) fail(429, 'Too many tries. Please wait a while, or call the shop.');
}

/* ---------- secrets ---------- */
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
async function same(a, b) {
  const [x, y] = await Promise.all([sha(a), sha(b)]);
  let d = 0; for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}
async function stretch(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, key, 256));
}
async function setPassword(db, password) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 200) fail(400, 'Use a password of at least 10 characters.');
  const salt = random(16);
  // A new password signs out every device.
  await db.batch([kvPut(db, 'password', salt + ':' + await stretch(password, salt)), db.prepare('DELETE FROM sessions')]);
}
async function checkPassword(db, password) {
  const [salt, want] = (await kvGet(db, 'password') ?? ':').split(':');
  return !!want && typeof password === 'string' && password.length <= 200 && same(await stretch(password, salt), want);
}
const cookie = (v, age) => `__Host-shop=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const sessionOf = req => req.headers.get('cookie')?.match(/(?:^|;\s*)__Host-shop=([a-f0-9]{64})(?:;|$)/)?.[1];
async function signIn(db) {
  const id = random(32), now = Date.now();
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires<?').bind(now),
    db.prepare('INSERT INTO sessions(id,expires) VALUES(?,?)').bind(await sha(id), now + SESSION_DAYS * 864e5),
  ]);
  return json({ ok: true }, 200, { 'set-cookie': cookie(id, SESSION_DAYS * 86400) });
}
async function signedIn(db, req) {
  const id = sessionOf(req);
  return !!id && !!await db.prepare('SELECT 1 FROM sessions WHERE id=? AND expires>?').bind(await sha(id), Date.now()).first();
}

/* ---------- checking input ---------- */
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);
const line = (v, max) => text(v, max).replace(/\s+/g, ' ');
const isInt = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;

function details(b, byOwner) {
  const d = {
    name: line(b.name, 80), phone: line(b.phone, 30), email: line(b.email, 120),
    year: line(b.year, 4), make: line(b.make, 40), model: line(b.model, 40),
    plate: line(b.plate, 12).toUpperCase(), mileage: line(b.mileage, 12),
    stay: b.stay === 'wait' ? 'wait' : 'drop', issue: text(b.issue, 1000),
  };
  if (!d.name) fail(400, 'Please add a name.');
  const digits = d.phone.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) fail(400, 'Please add a phone number with its area code.');
  d.phone_key = digits.length === 11 && digits[0] === '1' ? digits.slice(1) : digits;
  if (d.email && !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(d.email)) fail(400, 'That email address doesn’t look right.');
  if (d.year && !(/^\d{4}$/.test(d.year) && +d.year >= 1900 && +d.year <= new Date().getFullYear() + 2)) fail(400, 'Please check the vehicle year.');
  if (!byOwner && !(d.year && d.make && d.model)) fail(400, 'Please add the year, make and model.');
  return d;
}

function cleanSettings(x) {
  const bad = m => fail(400, m);
  const range = (r, what) => {
    if (r === null) return null;
    if (!Array.isArray(r) || !isInt(r[0], 0, 1439) || !isInt(r[1], 1, 1440) || r[0] >= r[1]) bad(`${what}: the end has to be after the start.`);
    return [r[0], r[1]];
  };
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  if (!Array.isArray(x.hours) || x.hours.length !== 7) bad('Weekly hours are missing.');
  if (!isInt(x.step, 5, 480)) bad('Check how often a start time is offered.');
  if (!isInt(x.capacity, 1, 50)) bad('Cars at the same time must be 1 or more.');
  if (!isInt(x.noticeHours, 0, 720)) bad('Check the shortest notice.');
  if (!isInt(x.maxDays, 1, 365)) bad('Customers can book 1 to 365 days ahead.');
  if (!Array.isArray(x.services) || !x.services.length || x.services.length > 40) bad('Keep at least one service.');
  const ids = new Set();
  const services = x.services.map(s => {
    const name = line(s.name, 50), id = String(s.id);
    if (!name) bad('Every service needs a name.');
    if (!/^[a-z0-9-]{1,40}$/.test(id) || ids.has(id)) bad('Two services clash. Remove one and add it again.');
    if (!isInt(s.minutes, 5, 1440)) bad(`${name}: check the length.`);
    ids.add(id);
    return { id, name, minutes: s.minutes, on: !!s.on };
  });
  const special = {};
  const old = addDays(shopNow().date, -31);
  for (const [d, v] of Object.entries(x.special ?? {})) {
    if (!validDate(d)) bad('A special date is not valid.');
    if (d >= old) special[d] = { note: line(v?.note, 60), hours: range(v?.hours ?? null, d) };
  }
  const blocks = (Array.isArray(x.blocks) ? x.blocks : []).filter(b => b?.date >= old).map(b => {
    if (!validDate(b.date)) bad('A blocked time has a wrong date.');
    const [start, end] = range([b.start, b.end], 'Blocked time');
    return { id: line(b.id, 40), date: b.date, start, end, note: line(b.note, 60) };
  });
  if (Object.keys(special).length > 400 || blocks.length > 1000) bad('That is too many special dates.');
  return {
    paused: !!x.paused, hours: x.hours.map((h, i) => range(h, DAYS[i])), dailyBreak: range(x.dailyBreak ?? null, 'Daily break'),
    step: x.step, capacity: x.capacity, noticeHours: x.noticeHours, maxDays: x.maxDays, services, special, blocks,
  };
}

/* ---------- bookings ---------- */
const roomTaken = async (db, from, to, notId = 0) => (await db.prepare(
  `SELECT date,start,minutes FROM bookings WHERE date BETWEEN ? AND ? AND id<>? AND ${TAKES_ROOM}`).bind(from, to, notId).all()).results;

// SQL that is true only while there is room. It runs in the same statement as the write,
// so two people pressing "Book" at once can't both get the last place.
const HAS_ROOM = `NOT EXISTS (SELECT 1 FROM (SELECT ?1 AS p UNION SELECT start FROM bookings
    WHERE date=?2 AND id<>?3 AND start>?1 AND start<?4 AND ${TAKES_ROOM}) t
  WHERE (SELECT COUNT(*) FROM bookings b WHERE b.date=?2 AND b.id<>?3 AND b.start<=t.p AND b.start+b.minutes>t.p
    AND b.status NOT IN ('cancelled','no_show')) >= ?5)`;
const roomArgs = (date, start, minutes, id, cap) => [start, date, id, start + minutes, cap];

const GONE = 'That time was just taken. Please pick another.';
const newRef = () => 'LP-' + [...crypto.getRandomValues(new Uint8Array(6))].map(b => '23456789ABCDEFGHJKMNPQRSTUVWXYZW'[b & 31]).join('');

async function insertBooking(db, row, cap) {
  const cols = Object.keys(row);
  const r = await db.prepare(`INSERT INTO bookings(${cols.join(',')}) SELECT ${cols.map((_, i) => '?' + (i + 6)).join(',')} WHERE ${HAS_ROOM}`)
    .bind(...roomArgs(row.date, row.start, row.minutes, 0, cap), ...Object.values(row)).run();
  return r.meta.changes ? r.meta.last_row_id : 0;
}
async function moveBooking(db, id, set, date, start, minutes, cap) {
  const cols = Object.keys(set);
  const r = await db.prepare(`UPDATE bookings SET ${cols.map((c, i) => `${c}=?${i + 6}`).join(',')} WHERE id=?3 AND ${HAS_ROOM}`)
    .bind(...roomArgs(date, start, minutes, id, cap), ...Object.values(set)).run();
  return r.meta.changes > 0;
}
const forCustomer = b => ({
  ref: b.ref, status: b.status, date: b.date, start: b.start, minutes: b.minutes, service: b.service_name,
  name: b.name, year: b.year, make: b.make, model: b.model, stay: b.stay,
});
async function byToken(db, req, must = true) {
  const t = req.headers.get('x-booking') ?? '';
  const b = /^[a-f0-9]{40}$/.test(t) ? await db.prepare('SELECT * FROM bookings WHERE token=?').bind(await sha(t)).first() : null;
  if (!b && must) fail(404, 'We can’t find that booking. Check the link, or call the shop.');
  return b;
}
const isAhead = (b, now) => b.date > now.date || (b.date === now.date && b.start > now.minute);

async function customerApi(req, env, url, path) {
  const db = env.DB, now = shopNow(), ip = req.headers.get('cf-connecting-ip') ?? 'local';
  const route = req.method + ' ' + path;

  if (route === 'GET /api/config') {
    const s = await getSettings(db);
    const special = Object.entries(s.special).filter(([d]) => d >= now.date && d <= addDays(now.date, 30))
      .sort().map(([date, v]) => ({ date, note: v.note, hours: v.hours }));
    return json({ paused: s.paused, today: now.date, maxDays: s.maxDays, hours: s.hours, special, services: s.services.filter(x => x.on).map(({ id, name }) => ({ id, name })) });
  }

  if (route === 'GET /api/slots') {
    const s = await getSettings(db), from = url.searchParams.get('from'), days = +url.searchParams.get('days');
    if (!validDate(from) || !isInt(days, 1, 42)) fail(400, 'Bad dates.');
    const mine = await byToken(db, req, false);
    const minutes = mine?.minutes ?? s.services.find(x => x.on && x.id === url.searchParams.get('service'))?.minutes;
    if (!minutes) fail(400, 'Please pick a service.');
    const taken = await roomTaken(db, from, addDays(from, days - 1), mine?.id);
    return json({
      days: Array.from({ length: days }, (_, i) => {
        const date = addDays(from, i);
        return { date, open: !!hoursOn(s, date), slots: freeSlots(s, date, minutes, taken.filter(b => b.date === date), now) };
      }),
    });
  }

  if (route === 'POST /api/bookings') {
    const b = await body(req);
    if (b.hp_check) fail(400, 'Something went wrong. Please call the shop.'); // hidden field only bots fill in
    const d = details(b, false), s = await getSettings(db);
    const service = s.services.find(x => x.on && x.id === b.service) ?? fail(400, 'Please pick a service.');
    if (!validDate(b.date) || !isInt(b.start, 0, 1439)) fail(400, 'Please pick a time.');
    if (!freeSlots(s, b.date, service.minutes, await roomTaken(db, b.date, b.date), now).includes(b.start)) fail(409, GONE, 'taken');
    await limit(db, 'book:' + ip, 8, 3600);
    const open = await db.prepare(`SELECT COUNT(*) n FROM bookings WHERE phone_key=? AND date>=? AND status='booked' AND source='online'`).bind(d.phone_key, now.date).first();
    if (open.n >= 4) fail(429, 'There are already several bookings under that phone number. Please call the shop.');
    const token = random(20), at = Date.now(), ref = newRef();
    const id = await insertBooking(db, {
      ref, token: await sha(token), source: 'online', news: 'new', date: b.date, start: b.start, minutes: service.minutes,
      service: service.id, service_name: service.name, ...d, created_at: at, updated_at: at,
    }, s.capacity);
    if (!id) fail(409, GONE, 'taken');
    return json({ token, ref }, 201);
  }

  if (route === 'GET /api/booking') {
    const b = await byToken(db, req);
    return json({ ...forCustomer(b), canChange: b.status === 'booked' && isAhead(b, now) });
  }
  if (route === 'POST /api/booking/cancel' || route === 'POST /api/booking/move') {
    const b = await byToken(db, req), x = await body(req);
    if (b.status !== 'booked' || !isAhead(b, now)) fail(409, 'This booking can’t be changed online any more. Please call the shop.');
    if (path.endsWith('cancel')) {
      await db.prepare(`UPDATE bookings SET status='cancelled', cancelled_by='customer', news='cancelled', updated_at=? WHERE id=? AND status='booked'`).bind(Date.now(), b.id).run();
    } else {
      await limit(db, 'move:' + ip, 20, 3600);
      const s = await getSettings(db);
      if (!validDate(x.date) || !isInt(x.start, 0, 1439)) fail(400, 'Please pick a time.');
      if (!freeSlots(s, x.date, b.minutes, await roomTaken(db, x.date, x.date, b.id), now).includes(x.start)) fail(409, GONE, 'taken');
      const news = b.news === 'new' ? 'new' : 'moved';
      if (!await moveBooking(db, b.id, { date: x.date, start: x.start, news, moves_customer: b.moves_customer + (x.date !== b.date || x.start !== b.start ? 1 : 0), updated_at: Date.now() }, x.date, x.start, b.minutes, s.capacity)) fail(409, GONE, 'taken');
    }
    return json({ ok: true });
  }
  fail(404, 'Not found.');
}

/* ---------- owner ---------- */
const forOwner = ({ token, phone_key, ...b }) => b;
const CSV = ['ref', 'status', 'date', 'time', 'minutes', 'service_name', 'name', 'phone', 'email', 'year', 'make', 'model', 'plate', 'mileage', 'stay', 'paid_by', 'cancelled_by', 'moves_customer', 'moves_shop', 'issue', 'shop_notes', 'source'];
const csvCell = v => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stops spreadsheets running it as a formula
  return '"' + s.replaceAll('"', '""') + '"';
};
// Each number on the Stats page, and the list behind it, uses the same rule. ?T is today.
const STATS = {
  all: '1', showed: `status IN ('in_shop','done')`, no_show: `status='no_show'`,
  unmarked: `status='booked' AND date<?T`, upcoming: `status='booked' AND date>=?T`,
  kept: `status<>'cancelled'`, drop: `status<>'cancelled' AND stay='drop'`, wait: `status<>'cancelled' AND stay='wait'`,
  done: `status='done'`, ...Object.fromEntries(PAID.map(p => ['paid_' + (p || 'unset'), `status='done' AND paid_by='${p}'`])),
  cancelled: `status='cancelled'`, cancelled_customer: `status='cancelled' AND cancelled_by='customer'`, cancelled_shop: `status='cancelled' AND cancelled_by<>'customer'`,
  moved: `moves_customer+moves_shop>0`, moved_customer: 'moves_customer>0', moved_shop: 'moves_shop>0',
};
const clock = m => String(m / 60 | 0).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

async function ownerApi(req, env, url, path) {
  const db = env.DB, now = shopNow(), ip = req.headers.get('cf-connecting-ip') ?? 'local';
  const route = req.method + ' ' + path;

  if (route === 'GET /api/owner/state') {
    return json({ ready: !!await kvGet(db, 'password'), codeSet: !!env.SETUP_CODE, signedIn: await signedIn(db, req) });
  }
  if (route === 'POST /api/owner/setup') { // first set-up, and "forgot password"
    await limit(db, 'setup:' + ip, 6, 900);
    const b = await body(req);
    if (!env.SETUP_CODE || env.SETUP_CODE.length < 12) fail(403, 'Add a SETUP_CODE secret of at least 12 characters in Cloudflare first.');
    if (typeof b.code !== 'string' || !await same(b.code.trim(), env.SETUP_CODE)) fail(403, 'That setup code is wrong.');
    await setPassword(db, b.password);
    return signIn(db);
  }
  if (route === 'POST /api/owner/login') {
    await limit(db, 'login:' + ip, 8, 900);
    if (!await checkPassword(db, (await body(req)).password)) fail(403, 'That password is wrong.');
    return signIn(db);
  }

  if (!await signedIn(db, req)) fail(401, 'Please sign in.');

  if (route === 'POST /api/owner/logout') {
    await db.prepare('DELETE FROM sessions WHERE id=?').bind(await sha(sessionOf(req))).run();
    return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
  }
  if (route === 'POST /api/owner/password') {
    await limit(db, 'login:' + ip, 8, 900);
    const b = await body(req);
    if (!await checkPassword(db, b.current)) fail(403, 'Your current password is wrong.');
    await setPassword(db, b.password);
    return signIn(db);
  }

  if (route === 'GET /api/owner/settings') return json({ settings: await getSettings(db), today: now.date, minute: now.minute });
  if (route === 'PUT /api/owner/settings') {
    const s = cleanSettings(await body(req));
    await kvPut(db, 'settings', JSON.stringify(s)).run();
    const ahead = (await db.prepare(`SELECT * FROM bookings WHERE date>=? AND status='booked' ORDER BY date,start`).bind(now.date).all()).results;
    return json({ settings: s, outside: ahead.filter(b => !shopOpen(s, b.date, b.start, b.minutes)).map(forOwner) });
  }

  if (route === 'GET /api/owner/news') {
    const r = await db.prepare(`SELECT * FROM bookings WHERE news<>'' ORDER BY updated_at DESC LIMIT 50`).all();
    return json({ news: r.results.map(forOwner) });
  }
  if (route === 'POST /api/owner/news/clear') {
    await db.prepare(`UPDATE bookings SET news='' WHERE news<>''`).run();
    return json({ ok: true });
  }

  if (route === 'GET /api/owner/bookings') {
    const p = url.searchParams, where = [], args = [];
    if (p.has('from')) {
      if (!validDate(p.get('from')) || !validDate(p.get('to'))) fail(400, 'Bad dates.');
      where.push('date BETWEEN ? AND ?'); args.push(p.get('from'), p.get('to'));
    }
    if (p.has('stat')) {
      const rule = Object.hasOwn(STATS, p.get('stat')) ? STATS[p.get('stat')] : fail(400, 'Unknown statistic.');
      where.push(`(${rule.replace('?T', '?')})`); if (rule.includes('?T')) args.push(now.date);
    }
    const scope = p.get('scope');
    if (scope === 'upcoming') { where.push(`date>=? AND status IN ('booked','in_shop')`); args.push(now.date); }
    if (scope === 'past') { where.push(`(date<? OR status IN ('done','no_show'))`); args.push(now.date); }
    if (scope === 'cancelled') where.push(`status='cancelled'`);
    if (p.has('phone')) { where.push('phone_key=?'); args.push(p.get('phone')); }
    const q = line(p.get('q'), 60);
    if (q) {
      const like = v => '%' + v.replace(/[\\%_]/g, '\\$&') + '%', digits = q.replace(/\D/g, '');
      const isPhone = digits.length >= 3 && /^[\d\s()+.-]+$/.test(q);
      where.push(`((name||' '||ref||' '||plate||' '||email||' '||year||' '||make||' '||model) LIKE ? ESCAPE '\\'${isPhone ? ' OR phone_key LIKE ?' : ''})`);
      args.push(like(q)); if (isPhone) args.push(like(digits));
    }
    const back = scope && scope !== 'upcoming' || p.has('phone');
    const r = await db.prepare(`SELECT * FROM bookings ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY date ${back ? 'DESC' : ''}, start LIMIT 301`).bind(...args).all();
    return json({ bookings: r.results.slice(0, 300).map(forOwner), more: r.results.length > 300 });
  }

  if (route === 'GET /api/owner/stats') {
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (!validDate(from) || !validDate(to)) fail(400, 'Bad dates.');
    const sums = Object.entries(STATS).map(([k, rule]) => `COALESCE(SUM(${rule.replace('?T', '?3')}),0) AS "${k}"`);
    return json({ stats: await db.prepare(`SELECT ${sums.join(',')} FROM bookings WHERE date BETWEEN ?1 AND ?2`).bind(from, to, now.date).first() });
  }

  if (route === 'POST /api/owner/bookings') {
    const b = await body(req), s = await getSettings(db), d = details(b, true);
    const service = s.services.find(x => x.id === b.service) ?? fail(400, 'Please pick a service.');
    const minutes = b.minutes ?? service.minutes;
    if (!validDate(b.date) || !isInt(b.start, 0, 1439) || !isInt(minutes, 5, 1440)) fail(400, 'Check the date, time and length.');
    if (!b.force && !shopOpen(s, b.date, b.start, minutes)) fail(409, 'The shop is closed or that time is blocked.', 'conflict');
    const at = Date.now(), ref = newRef();
    const id = await insertBooking(db, {
      ref, source: 'shop', date: b.date, start: b.start, minutes, service: service.id, service_name: service.name, ...d,
      shop_notes: text(b.shop_notes, 2000), created_at: at, updated_at: at,
    }, b.force ? 1e6 : s.capacity);
    if (!id) fail(409, 'That time is already full.', 'conflict');
    return json({ id, ref }, 201);
  }

  const one = path.match(/^\/api\/owner\/bookings\/(\d{1,12})$/);
  if (one) {
    const old = await db.prepare('SELECT * FROM bookings WHERE id=?').bind(+one[1]).first() ?? fail(404, 'That booking no longer exists.');
    if (req.method === 'DELETE') {
      await db.prepare('DELETE FROM bookings WHERE id=?').bind(old.id).run();
      return json({ ok: true });
    }
    if (req.method === 'PATCH') {
      const b = await body(req), s = await getSettings(db), set = { updated_at: Date.now() };
      if ('name' in b) Object.assign(set, details({ ...old, ...b }, true));
      if ('shop_notes' in b) set.shop_notes = text(b.shop_notes, 2000);
      if ('news' in b) set.news = '';
      if ('status' in b) { if (!STATUSES.includes(b.status)) fail(400, 'Unknown status.'); set.status = b.status; if (b.status !== old.status) set.cancelled_by = b.status === 'cancelled' ? 'shop' : ''; }
      if ('paid_by' in b) { if (!PAID.includes(b.paid_by)) fail(400, 'Unknown payment type.'); set.paid_by = b.paid_by; }
      if ('service' in b && b.service !== old.service) {
        const v = s.services.find(x => x.id === b.service) ?? fail(400, 'Please pick a service.');
        set.service = v.id; set.service_name = v.name;
      }
      const date = b.date ?? old.date, start = b.start ?? old.start, minutes = b.minutes ?? old.minutes;
      if (!validDate(date) || !isInt(start, 0, 1439) || !isInt(minutes, 5, 1440)) fail(400, 'Check the date, time and length.');
      Object.assign(set, { date, start, minutes });
      if (date !== old.date || start !== old.start) set.moves_shop = old.moves_shop + 1;
      const room = st => st !== 'cancelled' && st !== 'no_show';
      const needsRoom = room(set.status ?? old.status) && (date !== old.date || start !== old.start || minutes !== old.minutes || !room(old.status));
      if (needsRoom && !b.force && !shopOpen(s, date, start, minutes)) fail(409, 'The shop is closed or that time is blocked.', 'conflict');
      if (!await moveBooking(db, old.id, set, date, start, minutes, needsRoom && !b.force ? s.capacity : 1e6)) fail(409, 'That time is already full.', 'conflict');
      return json({ booking: forOwner(await db.prepare('SELECT * FROM bookings WHERE id=?').bind(old.id).first()) });
    }
  }

  if (route === 'GET /api/owner/customers') {
    const q = line(url.searchParams.get('q'), 60), like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%', digits = q.replace(/\D/g, '');
    const r = await db.prepare(`SELECT phone_key, name, phone, email, MAX(id) last_id, COUNT(*) visits,
        MAX(CASE WHEN ${TAKES_ROOM} THEN date END) last_date, SUM(status='no_show') no_shows,
        GROUP_CONCAT(DISTINCT TRIM(year||' '||make||' '||model)) cars
      FROM bookings GROUP BY phone_key
      HAVING ?1='' OR name LIKE ?2 ESCAPE '\\' OR cars LIKE ?2 ESCAPE '\\' OR (?3<>'' AND phone_key LIKE '%'||?3||'%')
      ORDER BY name COLLATE NOCASE LIMIT 301`).bind(q, like, digits.length >= 3 ? digits : '').all();
    return json({ customers: r.results.slice(0, 300), more: r.results.length > 300 });
  }

  if (route === 'GET /api/owner/export.csv') {
    const rows = (await db.prepare('SELECT * FROM bookings ORDER BY date,start').all()).results;
    const out = [CSV, ...rows.map(b => CSV.map(c => c === 'time' ? clock(b.start) : b[c]))].map(r => r.map(csvCell).join(',')).join('\r\n');
    return new Response('\ufeff' + out, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="bookings-${now.date}.csv"`, 'cache-control': 'no-store' } });
  }
  fail(404, 'Not found.');
}

/* ---------- entry ---------- */
async function body(req) {
  if (!req.headers.get('content-type')?.startsWith('application/json')) fail(415, 'Bad request.');
  const raw = await req.text();
  if (raw.length > 200000) fail(413, 'That is too much text.');
  try { const v = JSON.parse(raw); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* below */ }
  fail(400, 'Bad request.');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname;
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      const origin = req.headers.get('origin');
      if (req.method !== 'GET' && origin && origin !== url.origin) fail(403, 'Bad request.');
      await prepare(env.DB);
      return await (path.startsWith('/api/owner/') ? ownerApi : customerApi)(req, env, url, path);
    } catch (e) {
      if (e instanceof Oops) return json({ error: e.message, code: e.code }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong. Please try again, or call 250-478-4222.' }, 500);
    }
  },
};
