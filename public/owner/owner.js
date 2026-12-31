import { $, DAYS, addDays, api, car, date, h, shortDate, span, time, weekday } from '/lib.js';

const app = $('#app'), dlg = $('#dlg');
const STATUS = { booked: 'Booked', in_shop: 'In the shop', done: 'Done', no_show: 'No-show', cancelled: 'Cancelled' };
const PAID = { credit: 'Credit', debit: 'Debit', tap: 'Tap', other: 'Other' };
const NEWS = { new: 'New booking', moved: 'Customer moved it', cancelled: 'Customer cancelled' };
let S, today, minute, news = [], day, main, toastTimer, run = 0;

const owner = async (method, path, data) => {
  try { return await api(method, 'owner/' + path, data); }
  catch (e) { if (e.status === 401 && S) { S = null; dlg.close(); gate(); } throw e; }
};
const toast = t => { const el = $('#toast'); el.textContent = t; el.className = 'on'; clearTimeout(toastTimer); toastTimer = setTimeout(() => el.className = '', 3500); };
const clock = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const mins = v => { const m = /^(\d\d):(\d\d)/.exec(v); return m ? +m[1] * 60 + +m[2] : NaN; };
const hoursOn = d => Object.hasOwn(S.special, d) ? S.special[d].hours : S.hours[weekday(d)];
const phoneHref = p => 'tel:' + p.replace(/[^\d+]/g, '');
const uid = () => Math.random().toString(36).slice(2, 10);

/* ---------- signing in ---------- */
async function gate(reset) {
  const st = await api('GET', 'owner/state').catch(e => ({ error: e.message }));
  if (st.error) return app.replaceChildren(h('main', { class: 'gate' }, h('form', null, h('p', { class: 'error' }, st.error), h('button', { class: 'btn' }, 'Try again'))));
  if (st.signedIn) return start();
  const setup = reset || !st.ready, err = h('p', { class: 'error', role: 'alert' });
  const pw = h('input', { id: 'pw', type: 'password', required: true, autocomplete: setup ? 'new-password' : 'current-password', minLength: setup ? 10 : null });
  const code = h('input', { id: 'code', type: 'password', required: true, autocomplete: 'off' });
  app.replaceChildren(h('main', { class: 'gate' }, h('form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    const b = e.target.querySelector('.btn'); b.disabled = true;
    try { await api('POST', setup ? 'owner/setup' : 'owner/login', { password: pw.value, code: code.value }); await start(); }
    catch (x) { err.textContent = x.message; b.disabled = false; }
  } },
  h('h1', null, reset ? 'Reset the password' : setup ? 'Set up the owner page' : 'Shop bookings'),
  setup && h('label', null, 'Setup code', h('small', null, st.codeSet ? 'The SETUP_CODE saved in Cloudflare' : 'Not set yet. Add a secret named SETUP_CODE in Cloudflare first.'), code),
  h('label', null, setup ? 'Choose a password' : 'Password', setup && h('small', null, 'At least 10 characters'), pw), err,
  h('button', { class: 'btn' }, setup ? 'Save and open' : 'Sign in'),
  st.ready && h('button', { type: 'button', class: 'text', onclick: () => gate(!reset) }, reset ? 'Back to sign in' : 'Forgot password'))));
  (setup ? code : pw).focus();
}

async function start() {
  await loadSettings();
  main = h('main', { class: 'main' });
  const tab = (id, name) => h('a', { href: '#' + id, 'data-tab': id }, name);
  app.replaceChildren(h('div', { class: 'shell' },
    h('div', { class: 'side' }, h('div', { class: 'brand' }, 'Langford Parkway', h('span', null, 'Shop bookings')),
      h('nav', { 'aria-label': 'Main' }, tab('schedule', 'Schedule'), tab('bookings', 'Bookings'), tab('customers', 'Customers'), tab('stats', 'Stats'), tab('hours', 'Hours')),
      h('a', { class: 'site', href: '/', target: '_blank' }, 'See customer website')), main));
  day ??= today; await poll(true); route();
}
async function loadSettings() { const r = await owner('GET', 'settings'); S = r.settings; today = r.today; minute = r.minute; }

/* ---------- screens ---------- */
const SCREENS = { schedule, bookings, customers, stats, hours };
let screen = 'schedule', dirty = false;
function route() {
  if (!S) return;
  const id = location.hash.slice(1);
  if (dirty && id !== 'hours') {
    if (!confirm('Leave without saving your changes to the hours?')) return history.replaceState(null, '', '#hours');
    dirty = false;
  } else if (dirty) return;
  screen = SCREENS[id] ? id : 'schedule';
  for (const a of document.querySelectorAll('[data-tab]')) a.dataset.tab === screen ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  main.replaceChildren(h('p', { class: 'soft' }, 'Loading…'));
  scrollTo(0, 0); draw();
}
const draw = () => SCREENS[screen]().catch(e => { if (S) main.replaceChildren(h('p', { class: 'error' }, e.message), h('div', null, h('button', { class: 'btn', onclick: draw }, 'Try again'))); });
addEventListener('hashchange', route);
addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
const refresh = () => { if (screen === 'schedule' || screen === 'stats') draw(); else if (screen !== 'hours') main.querySelector('.find')?.reload(); };

// Looks for new bookings every 30 seconds while the page is in view.
async function poll(first) {
  try {
    const fresh = (await owner('GET', 'news')).news, sig = n => n.map(b => b.id + ':' + b.updated_at).join();
    const changed = sig(fresh) !== sig(news); news = fresh;
    document.title = (news.length ? `(${news.length}) ` : '') + 'Shop bookings';
    if (changed && !first) { if (news.length) toast(`${NEWS[news[0].news]}: ${news[0].name}`); refresh(); }
  } catch { /* the next try will do */ }
}
setInterval(() => { if (S && !document.hidden) poll(); }, 30000);
document.addEventListener('visibilitychange', async () => { if (S && !document.hidden) { if (!dirty) await loadSettings().catch(() => {}); if (S) poll(); } });

function newsBox() {
  if (!news.length) return null;
  return h('section', { class: 'news' }, h('div', { class: 'bar' }, h('h2', null, news.length === 1 ? '1 update from customers' : `${news.length} updates from customers`),
    h('button', { class: 'text', onclick: async () => { await owner('POST', 'news/clear', {}); news = []; document.title = 'Shop bookings'; draw(); } }, 'Mark all as seen')),
  news.slice(0, 5).map(b => h('button', { class: 'item', onclick: () => open(b) }, h('b', null, `${NEWS[b.news]}: ${b.name}`), h('span', null, `${shortDate(b.date)}, ${time(b.start)}, ${b.service_name}`))),
  news.length > 5 && h('p', null, `And ${news.length - 5} more`));
}

async function schedule() {
  const mine = ++run, mon = addDays(day, -((weekday(day) + 6) % 7));
  const { bookings: all } = await owner('GET', `bookings?from=${mon}&to=${addDays(mon, 6)}`);
  if (mine !== run || screen !== 'schedule') return;
  const live = all.filter(b => b.status !== 'cancelled' && b.status !== 'no_show'), jobs = live.filter(b => b.date === day), hrs = hoursOn(day), sp = S.special[day];
  const go = d => { day = d; draw(); };
  main.replaceChildren(...[
    newsBox(),
    h('div', { class: 'bar' }, h('h1', null, date(day)),
      h('div', { class: 'nav2' }, h('button', { class: 'arrow', 'aria-label': 'Previous week', onclick: () => go(addDays(day, -7)) }, '‹'),
        h('button', { class: 'btn line', onclick: () => go(today) }, 'Today'), h('button', { class: 'arrow', 'aria-label': 'Next week', onclick: () => go(addDays(day, 7)) }, '›')),
      h('button', { class: 'btn', onclick: () => edit(null, { date: day }) }, 'Add booking')),
    h('div', { class: 'week' }, Array.from({ length: 7 }, (_, i) => {
      const d = addDays(mon, i), n = live.filter(b => b.date === d).length, shut = !hoursOn(d);
      return h('button', { class: [d === day && 'on', shut && 'shut', d === today && 'now'].filter(Boolean).join(' '), 'aria-pressed': String(d === day), onclick: () => go(d) },
        DAYS[weekday(d)].slice(0, 3), h('b', null, String(+d.slice(8))), n ? `${n} car${n > 1 ? 's' : ''}` : shut ? 'Closed' : 'Free');
    })),
    h('div', { class: 'bar' }, h('p', { style: { marginRight: 'auto' } }, h('b', null, hrs ? `Open ${time(hrs[0])} to ${time(hrs[1])}` : 'Closed'), sp?.note ? `, ${sp.note}` : ''),
      hrs && h('button', { class: 'btn line', onclick: blockTime }, 'Block time'), h('button', { class: 'btn line', onclick: changeDay }, 'Change this day')),
    board(jobs, hrs),
    jobs.length > 0 && h('div', { class: 'key' }, [['#c8101a', 'Booked'], ['#1d1414', 'In the shop'], ['#e6dada', 'Done']].map(([c, t]) => h('span', null, h('i', { style: { background: c } }), t))),
  ].filter(Boolean));
}

function board(jobs, hrs) {
  if (!hrs && !jobs.length) return h('div', { class: 'empty' }, h('p', null, 'The shop is closed and nothing is booked.'));
  const from = Math.floor(Math.min(hrs?.[0] ?? 1440, ...jobs.map(j => j.start)) / 60) * 60, to = Math.min(1440, Math.ceil(Math.max(hrs?.[1] ?? 0, ...jobs.map(j => j.start + j.minutes)) / 30) * 30), k = 1.5;
  const box = (a, b) => ({ top: (a - from) * k + 'px', height: (b - a) * k + 'px' }), lane = h('div', { class: 'lane' }), rows = [];
  for (let t = from; t < to; t += 30) rows.push(h('button', { class: 'row' + (t % 60 ? ' half' : ''), style: box(t, Math.min(to, t + 30)), 'aria-label': `Add a booking at ${time(t)}`, onclick: () => edit(null, { date: day, start: t }) }, t % 60 ? '' : time(t), h('span', null, '+ Add')));
  const shut = (a, b, txt, click) => { a = Math.max(a, from); b = Math.min(b, to); if (b > a) lane.append(h(click ? 'button' : 'div', { class: 'off', style: box(a, b), onclick: click }, txt)); };
  if (hrs) { shut(from, hrs[0], 'Closed'); shut(hrs[1], to, 'Closed'); }
  if (hrs && S.dailyBreak) shut(...S.dailyBreak, 'Daily break');
  for (const b of S.blocks.filter(b => b.date === day)) shut(b.start, b.end, `Blocked${b.note ? ': ' + b.note : ''}`, () => unblock(b));
  // Jobs that overlap share the width; each connected group is split into as many lanes as it needs.
  let group = [], end = -1;
  const place = () => {
    const ends = []; for (const j of group) { let i = ends.findIndex(e => e <= j.start); if (i < 0) i = ends.length; ends[i] = j.start + j.minutes; j.col = i; }
    for (const j of group) lane.append(h('button', { class: 'job ' + j.status, style: { ...box(j.start, j.start + j.minutes), left: j.col / ends.length * 100 + '%', width: 100 / ends.length + '%' }, onclick: () => open(j) },
      h('span', null, h('b', null, j.name), j.news ? ' (new)' : ''), h('span', null, `${time(j.start)}, ${j.service_name}`), h('span', null, [car(j), j.phone].filter(Boolean).join(', '))));
    group = [];
  };
  for (const j of jobs) { if (group.length && j.start >= end) { place(); end = -1; } group.push(j); end = Math.max(end, j.start + j.minutes); }
  place();
  if (day === today && minute > from && minute < to) lane.append(h('div', { class: 'nowline', style: { top: (minute - from) * k + 'px' } }));
  return h('div', { class: 'board', style: { height: (to - from) * k + 'px' } }, rows, lane);
}

/* ---------- side sheet ---------- */
function sheet(title, ...kids) {
  dlg.replaceChildren(h('div', { class: 'sheet' }, h('div', { class: 'bar' }, h('h2', { id: 'dlgt' }, title), h('button', { class: 'x', 'aria-label': 'Close', onclick: () => dlg.close() }, '×')), ...kids.filter(Boolean)));
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}
dlg.addEventListener('click', e => { if (e.target === dlg && !dlg.querySelector('form')) dlg.close(); });

async function putSettings(next) {
  const r = await owner('PUT', 'settings', next); S = r.settings;
  return r.outside;
}
// The dialog saves against the newest settings, so two open devices don't undo each other.
async function changeSettings(fn, done) {
  await loadSettings(); const next = structuredClone(S); fn(next);
  const out = await putSettings(next); draw();
  const hit = out.filter(b => b.date === day);
  if (hit.length) sheet('Saved, but check these', h('p', null, 'These bookings are now outside open hours. They haven’t been changed, so call the customers if you need to move them.'), people(hit));
  else { dlg.close(); toast(done); }
}
const formSheet = (title, fields, label, submit, extra) => {
  const err = h('p', { class: 'error', role: 'alert' });
  sheet(title, h('form', { class: 'set', style: { border: 0, padding: 0 }, onsubmit: async e => {
    e.preventDefault(); err.textContent = ''; const b = e.submitter; if (b) b.disabled = true;
    try { await submit(); } catch (x) { err.textContent = x.message; }
    if (b) b.disabled = false;
  } }, fields, err, h('div', { class: 'acts' }, h('button', { class: 'btn' }, label), extra)));
};
const timeIn = (id, v, x) => h('input', { id, type: 'time', step: 300, required: true, value: v == null ? '' : clock(v), ...x });
const need = (a, b) => { if (!(a < b)) throw new Error('The end has to be after the start.'); return [a, b]; };

function blockTime() {
  const d = day, hrs = hoursOn(d), a = timeIn('ba', hrs[0]), b = timeIn('bb', hrs[1]), note = h('input', { id: 'bn', maxLength: 60, placeholder: 'Optional, only you see this' });
  formSheet('Block time', [h('p', null, `Customers won’t be able to book this time on ${date(d)}.`), h('div', { class: 'cols' }, h('label', null, 'From', a), h('label', null, 'Until', b)), h('label', null, 'Reason', note)], 'Block it', () => {
    const [start, end] = need(mins(a.value), mins(b.value));
    return changeSettings(s => s.blocks.push({ id: uid(), date: d, start, end, note: note.value }), 'Time blocked');
  });
}
const unblock = b => sheet('Blocked time', h('div', { class: 'when' }, `${time(b.start)} to ${time(b.end)}`, h('span', null, date(b.date))), b.note && h('p', null, b.note),
  h('div', { class: 'acts' }, h('button', { class: 'btn', onclick: () => changeSettings(s => { s.blocks = s.blocks.filter(x => x.id !== b.id); }, 'Time opened again').catch(e => toast(e.message)) }, 'Open this time again')));
function changeDay() {
  const d = day, hrs = hoursOn(d), usual = S.hours[weekday(d)], base = hrs ?? usual ?? [480, 990];
  const shut = h('input', { id: 'cs', type: 'checkbox', checked: !hrs, onchange: () => { cols.hidden = shut.checked; } });
  const a = timeIn('ca', base[0]), b = timeIn('cb', base[1]), note = h('input', { id: 'cn', maxLength: 60, value: S.special[d]?.note ?? '', placeholder: 'Such as Christmas Day. Shown on the website.' });
  const cols = h('div', { class: 'cols', hidden: !hrs }, h('label', null, 'Open', a), h('label', null, 'Close', b));
  formSheet(date(d), [h('p', null, `This changes only this one day. Usual hours: ${usual ? `${time(usual[0])} to ${time(usual[1])}` : 'closed'}.`), h('label', { class: 'check' }, shut, 'Closed all day'), cols, h('label', null, 'Reason', note)], 'Save this day',
    () => { const v = shut.checked ? null : need(mins(a.value), mins(b.value)); return changeSettings(s => { s.special[d] = { note: note.value, hours: v }; }, 'Day saved'); },
    S.special[d] && h('button', { type: 'button', class: 'btn line', onclick: () => changeSettings(s => { delete s.special[d]; }, 'Back to usual hours').catch(e => toast(e.message)) }, 'Back to usual hours'));
}

/* ---------- one booking ---------- */
const times = n => n === 1 ? 'once' : `${n} times`;
const changes = b => [b.moves_customer && `Moved ${times(b.moves_customer)} online by the customer`, b.moves_shop && `Moved ${times(b.moves_shop)} by the shop`,
  b.status === 'cancelled' && (b.cancelled_by === 'customer' ? 'Cancelled online by the customer' : 'Cancelled by the shop')].filter(Boolean).join('\n');
function open(b) {
  const msg = h('div', { role: 'alert' });
  const patch = async (data, done) => {
    msg.replaceChildren();
    try { const r = await owner('PATCH', 'bookings/' + b.id, data); b = r.booking; toast(done); refresh(); open(b); }
    catch (e) { conflict(msg, e, () => patch({ ...data, force: true }, done)); }
  };
  if (b.news) owner('PATCH', 'bookings/' + b.id, { news: '' }).then(() => { b.news = ''; return poll(true); }).then(refresh).catch(() => {});
  const notes = h('textarea', { id: 'notes', maxLength: 2000, value: b.shop_notes });
  const del = h('button', { class: 'text error', onclick: async () => {
    if (!del.dataset.sure) { del.dataset.sure = 1; del.textContent = 'Yes, delete it for good'; return; }
    try { await owner('DELETE', 'bookings/' + b.id); dlg.close(); toast('Booking deleted'); refresh(); } catch (e) { toast(e.message); }
  } }, 'Delete this booking and its details');
  const facts = [['Phone', h('a', { href: phoneHref(b.phone) }, b.phone)], ['Email', b.email && h('a', { href: 'mailto:' + b.email }, b.email)], ['Vehicle', car(b)], ['Plate', b.plate], ['Mileage', b.mileage && /^\d+$/.test(b.mileage) ? (+b.mileage).toLocaleString('en-CA') + ' km' : b.mileage], ['Problem', b.issue], ['Plan', b.stay === 'wait' ? 'Wants to wait' : 'Leaving the vehicle'], ['Booked', `${b.source === 'online' ? 'Online' : 'By the shop'}, ${new Date(b.created_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' })}`], ['Changed', changes(b)], ['Reference', b.ref]];
  sheet(b.name,
    h('div', { class: 'when' }, `${date(b.date)}, ${time(b.start)}`, h('span', null, `${b.service_name}, ${span(b.minutes)}`)),
    h('div', { class: 'acts' }, h('a', { class: 'btn', href: phoneHref(b.phone) }, 'Call'), h('button', { class: 'btn line', onclick: () => edit(b) }, 'Edit or move'), h('button', { class: 'btn line', onclick: () => history1(b) }, 'Past visits')),
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Status' }, Object.entries(STATUS).map(([k, t]) => h('button', { 'aria-pressed': String(b.status === k), onclick: () => k !== b.status && patch({ status: k }, `Marked: ${t}`) }, t))), msg,
    h('div', { class: 'pay' }, h('h3', null, 'How they paid'), h('div', { class: 'seg', role: 'group', 'aria-label': 'How they paid' }, Object.entries(PAID).map(([k, t]) => h('button', { 'aria-pressed': String(b.paid_by === k), onclick: () => patch({ paid_by: b.paid_by === k ? '' : k }, b.paid_by === k ? 'Payment type cleared' : `Paid by: ${t}`) }, t)))),
    h('dl', { class: 'facts' }, facts.filter(f => f[1]).map(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
    h('label', null, 'Shop notes', h('small', null, 'Only you can see these'), notes),
    h('div', { class: 'acts' }, h('button', { class: 'btn', onclick: () => patch({ shop_notes: notes.value }, 'Notes saved') }, 'Save notes')), h('hr'), del);
}
function conflict(box, e, again) {
  box.replaceChildren(e.code === 'conflict' ? h('div', { class: 'warn' }, h('p', null, e.message), h('div', null, h('button', { type: 'button', class: 'btn', onclick: again }, 'Book it anyway'))) : h('p', { class: 'error' }, e.message));
  box.scrollIntoView({ block: 'nearest' });
}
const people = list => h('div', { class: 'rows' }, list.map(b => h('button', { onclick: () => open(b) },
  h('span', null, h('b', null, shortDate(b.date) + (b.date.slice(0, 4) !== today.slice(0, 4) ? ' ' + b.date.slice(0, 4) : '')), h('small', null, time(b.start))), h('span', null, b.name, h('small', null, b.phone)), h('span', null, car(b) || 'No vehicle', b.plate && h('small', null, b.plate)), h('span', null, b.service_name), h('span', null, h('span', { class: 'tag ' + b.status }, STATUS[b.status])))));

async function history1(c) {
  const key = c.phone_key ?? (d => d.length === 11 && d[0] === '1' ? d.slice(1) : d)(c.phone.replace(/\D/g, ''));
  try {
    const { bookings: l } = await owner('GET', 'bookings?phone=' + key);
    if (!l.length) return dlg.close();
    const cars = [...new Map(l.filter(car).map(b => [car(b) + b.plate, b])).values()], last = l.reduce((a, b) => a.id > b.id ? a : b);
    sheet(last.name, h('div', { class: 'acts' }, h('a', { class: 'btn', href: phoneHref(last.phone) }, 'Call ' + last.phone), h('button', { class: 'btn line', onclick: () => edit(null, { ...pickPerson(last), date: day }) }, 'Book again')),
      h('dl', { class: 'facts' }, [last.email && [h('dt', null, 'Email'), h('dd', null, h('a', { href: 'mailto:' + last.email }, last.email))], cars.length > 0 && [h('dt', null, cars.length > 1 ? 'Vehicles' : 'Vehicle'), h('dd', null, cars.map(b => car(b) + (b.plate ? `, ${b.plate}` : '')).join('\n'))]].filter(Boolean)),
      h('h3', null, `${l.length} booking${l.length > 1 ? 's' : ''}`),
      h('div', { class: 'rows people' }, l.map(b => h('button', { onclick: () => open(b) }, h('span', null, h('b', null, date(b.date, { month: 'short', day: 'numeric', year: 'numeric' }))), h('span', null, b.service_name, h('small', null, car(b))), h('span', null, h('span', { class: 'tag ' + b.status }, STATUS[b.status]))))));
  } catch (e) { toast(e.message); }
}
const pickPerson = ({ name, phone, email, year, make, model, plate }) => ({ name, phone, email, year, make, model, plate });

function edit(b, preset = {}) {
  const v = b ?? preset, msg = h('div', { role: 'alert' });
  const inp = (id, x) => h('input', { id: 'e-' + id, name: id, value: v[id] ?? '', ...x });
  const list = S.services.filter(s => s.on || s.id === v.service);
  if (b && !list.some(s => s.id === b.service)) list.unshift({ id: b.service, name: b.service_name, minutes: b.minutes });
  const len = h('input', { id: 'e-minutes', type: 'number', min: 5, max: 1440, step: 5, required: true, value: v.minutes ?? list[0]?.minutes ?? 60 });
  const svc = h('select', { id: 'e-service', onchange: () => { if (!b) len.value = list.find(s => s.id === svc.value).minutes; } }, list.map(s => h('option', { value: s.id }, s.name)));
  if (v.service) svc.value = v.service;
  const d = h('input', { id: 'e-date', type: 'date', required: true, value: v.date ?? today }), t = timeIn('e-start', v.start ?? hoursOn(v.date ?? today)?.[0] ?? 480);
  const stay = h('select', { id: 'e-stay' }, h('option', { value: 'drop' }, 'Leaving the vehicle'), h('option', { value: 'wait' }, 'Wants to wait')); stay.value = v.stay ?? 'drop';
  const issue = h('textarea', { id: 'e-issue', name: 'issue', maxLength: 1000, value: v.issue ?? '' });
  const save = async force => {
    msg.replaceChildren();
    const data = { ...Object.fromEntries(new FormData(form)), service: svc.value, date: d.value, start: mins(t.value), minutes: +len.value, stay: stay.value, force };
    try {
      if (b) { const r = await owner('PATCH', 'bookings/' + b.id, data); toast('Booking saved'); day = data.date; refresh(); open(r.booking); }
      else { await owner('POST', 'bookings', data); dlg.close(); toast('Booking added'); day = data.date; if (screen === 'schedule') draw(); else location.hash = 'schedule'; }
    } catch (e) { conflict(msg, e, () => save(true)); }
  };
  const form = h('form', { onsubmit: async e => { e.preventDefault(); const s = e.submitter; if (s) s.disabled = true; await save(false); if (s) s.disabled = false; } }, h('div', { class: 'fields' },
    h('label', { class: 'half' }, 'Date', d), h('label', { class: 'half' }, 'Time', t), h('label', { class: 'half' }, 'Service', svc), h('label', { class: 'half' }, 'Length in minutes', len),
    h('label', null, 'Name', inp('name', { maxLength: 80, required: true })), h('label', { class: 'half' }, 'Phone', inp('phone', { type: 'tel', maxLength: 30, required: true })), h('label', { class: 'half' }, 'Email', inp('email', { type: 'email', maxLength: 120 })),
    h('label', { class: 'third' }, 'Year', inp('year', { maxLength: 4, inputMode: 'numeric' })), h('label', { class: 'third' }, 'Make', inp('make', { maxLength: 40 })), h('label', { class: 'third wide' }, 'Model', inp('model', { maxLength: 40 })),
    h('label', { class: 'half' }, 'Plate', inp('plate', { maxLength: 12 })), h('label', { class: 'half' }, 'Mileage in km', inp('mileage', { maxLength: 12 })),
    h('label', null, 'Problem', issue), h('label', null, 'Plan', stay), msg, h('div', { class: 'acts' }, h('button', { class: 'btn' }, b ? 'Save changes' : 'Add booking'), h('button', { type: 'button', class: 'btn line', onclick: () => b ? open(b) : dlg.close() }, 'Go back'))));
  sheet(b ? 'Edit booking' : 'Add booking', form);
}

/* ---------- lists ---------- */
function finder(label, load, select) {
  let timer, n = 0;
  const q = h('input', { id: 'q', type: 'search', 'aria-label': label, placeholder: label, oninput: () => { clearTimeout(timer); timer = setTimeout(reload, 250); } }), out = h('div');
  const reload = async () => { const mine = ++n; try { const r = await load(q.value.trim()); if (mine === n) out.replaceChildren(...[r].flat()); } catch (e) { if (mine === n && S) out.replaceChildren(h('p', { class: 'error' }, e.message)); } };
  if (select) select.onchange = reload;
  const find = h('div', { class: 'find' }, q, select); find.reload = reload;
  return { find, out, reload };
}
const nothing = t => h('div', { class: 'empty' }, h('p', null, t));
const MORE = h('p', { class: 'hint' }, 'Showing the first 300. Search to narrow it down.');

async function bookings() {
  const scope = h('select', { id: 'scope', 'aria-label': 'Which bookings' }, [['upcoming', 'Upcoming'], ['past', 'Past and done'], ['cancelled', 'Cancelled'], ['all', 'All']].map(([v, t]) => h('option', { value: v }, t)));
  const f = finder('Search name, phone, plate, vehicle or reference', async q => {
    const r = await owner('GET', `bookings?scope=${scope.value}&q=${encodeURIComponent(q)}`);
    return r.bookings.length ? [people(r.bookings), r.more ? MORE : ''] : nothing(q ? 'Nothing matches that search.' : scope.value === 'upcoming' ? 'No upcoming bookings yet. New ones appear here by themselves.' : 'Nothing here yet.');
  }, scope);
  main.replaceChildren(...[newsBox(), h('div', { class: 'bar' }, h('h1', null, 'Bookings'), h('a', { class: 'btn line', href: '/api/owner/export.csv', download: '' }, 'Download as spreadsheet'), h('button', { class: 'btn', onclick: () => edit(null, { date: day }) }, 'Add booking')), f.find, f.out].filter(Boolean));
  await f.reload();
}
async function customers() {
  const f = finder('Search name, phone or vehicle', async q => {
    const r = await owner('GET', 'customers?q=' + encodeURIComponent(q));
    return r.customers.length ? [h('div', { class: 'rows people' }, r.customers.map(c => h('button', { onclick: () => history1(c) }, h('span', null, h('b', null, c.name), h('small', null, c.phone)), h('span', null, c.cars?.split(',').filter(Boolean).join(', ') || 'No vehicle', c.email && h('small', null, c.email)),
      h('span', null, `${c.visits} booking${c.visits > 1 ? 's' : ''}`, h('small', null, c.no_shows ? `${c.no_shows} no-show${c.no_shows > 1 ? 's' : ''}` : c.last_date ? 'Latest ' + date(c.last_date, { month: 'short', day: 'numeric', year: 'numeric' }) : ''))))), r.more ? MORE : ''] : nothing(q ? 'Nobody matches that search.' : 'Customers appear here after their first booking.');
  });
  main.replaceChildren(h('div', { class: 'bar' }, h('h1', null, 'Customers')), f.find, f.out);
  await f.reload();
}

/* ---------- statistics ---------- */
let period = 'month';
function periodDates() {
  const y = +today.slice(0, 4), m = +today.slice(5, 7), day1 = (yy, mm) => new Date(Date.UTC(yy, mm - 1, 1)).toISOString().slice(0, 10);
  return { month: [day1(y, m), addDays(day1(y, m + 1), -1)], last: [day1(y, m - 1), addDays(day1(y, m), -1)], quarter: [addDays(today, -89), today], year: [`${y}-01-01`, `${y}-12-31`], all: ['2000-01-01', '2999-12-31'] }[period];
}
const pct = (n, of) => of ? Math.round(n / of * 100) + '%' : '0%';
async function stats() {
  const mine = ++run, [from, to] = periodDates(), { stats: s } = await owner('GET', `stats?from=${from}&to=${to}`);
  if (mine !== run || screen !== 'stats') return;
  const list = async (key, title) => {
    try {
      const r = await owner('GET', `bookings?from=${from}&to=${to}&stat=${key}`);
      sheet(title, h('p', { class: 'soft' }, `${r.bookings.length}${r.more ? '+' : ''} booking${r.bookings.length === 1 ? '' : 's'}. Click one to see the customer and vehicle.`), people(r.bookings));
    } catch (e) { toast(e.message); }
  };
  // One bar per answer; the share is out of `of`. A bar opens the bookings it counts.
  const bars = (title, note, of, rows) => h('section', { class: 'stat' }, h('h2', null, title), h('p', { class: 'soft' }, note),
    of ? h('div', null, rows.map(([key, label]) => h('button', { class: 'barrow', disabled: !s[key], onclick: () => list(key, label) },
      h('span', null, label), h('span', { class: 'num' }, h('b', null, String(s[key])), ` ${pct(s[key], of)}`), h('span', { class: 'track', 'aria-hidden': 'true' }, h('i', { style: { width: s[key] / of * 100 + '%' } })))))
      : h('p', { class: 'none' }, 'Nothing to show for this period yet.'));
  const pick = h('select', { id: 'period', 'aria-label': 'Period', onchange: () => { period = pick.value; draw(); } }, [['month', 'This month'], ['last', 'Last month'], ['quarter', 'Last 90 days'], ['year', 'This year'], ['all', 'All time']].map(([v, t]) => h('option', { value: v }, t)));
  pick.value = period;
  const came = s.showed + s.no_show, big = (n, t) => h('div', null, h('strong', null, n), h('span', null, t));
  main.replaceChildren(...[h('div', { class: 'bar' }, h('h1', null, 'Stats'), h('div', { style: { width: '190px' } }, pick)),
    h('div', { class: 'head' }, big(String(s.all), `booking${s.all === 1 ? '' : 's'}, ${s.upcoming} still to come`), big(came ? pct(s.showed, came) : '–', came ? 'of customers showed up' : 'showed up (none marked yet)'), big(s.all ? pct(s.cancelled, s.all) : '–', 'of bookings cancelled')),
    s.unmarked > 0 && h('div', { class: 'warn' }, h('p', null, `${s.unmarked} past booking${s.unmarked === 1 ? ' isn’t' : 's aren’t'} marked yet, so ${s.unmarked === 1 ? 'it isn’t' : 'they aren’t'} counted in who showed up.`), h('div', null, h('button', { class: 'btn', onclick: () => list('unmarked', 'Past bookings to mark') }, 'Mark them now'))),
    h('div', { class: 'statgrid' },
      bars('Who shows up', 'Out of bookings you’ve marked', came, [['showed', 'Showed up'], ['no_show', 'Didn’t show up']]),
      bars('Leaving the vehicle or waiting', 'What customers planned, not counting cancelled bookings', s.kept, [['drop', 'Leaving the vehicle'], ['wait', 'Waiting at the shop']]),
      bars('How they pay', 'Out of bookings marked Done', s.done, [...Object.entries(PAID).map(([k, t]) => ['paid_' + k, t]), ['paid_unset', 'Not filled in']]),
      bars('Cancelled or changed', 'Out of all bookings. One booking can be in more than one row', s.all, [['cancelled_customer', 'Cancelled online by the customer'], ['cancelled_shop', 'Cancelled by the shop'], ['moved_customer', 'Time changed online by the customer'], ['moved_shop', 'Time changed by the shop']])),
    h('p', { class: 'hint' }, 'Periods go by the appointment date. If a customer phones to cancel or change and you do it here, it counts as “by the shop”.')].filter(Boolean));
}

/* ---------- hours and settings ---------- */
function holidays(y) {
  const iso = (m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, nth = (m, n) => iso(m, 1 + (8 - weekday(iso(m, 1))) % 7 + (n - 1) * 7);
  const a = y % 19, b = y / 100 | 0, c = y % 100, g = (8 * b + 13) / 25 | 0, H = (19 * a + b - (b / 4 | 0) - g + 15) % 30, m = (a + 11 * H) / 319 | 0, r = (2 * (b % 4) + 2 * (c / 4 | 0) - c % 4 - H + m + 32) % 7, mo = (H - m + r + 90) / 25 | 0, easter = iso(mo, (H - m + r + mo + 19) % 32);
  const may25 = iso(5, 25);
  return [[iso(1, 1), 'New Year’s Day'], [nth(2, 3), 'Family Day'], [addDays(easter, -2), 'Good Friday'], [addDays(may25, -((weekday(may25) + 6) % 7 || 7)), 'Victoria Day'], [iso(7, 1), 'Canada Day'], [nth(8, 1), 'B.C. Day'], [nth(9, 1), 'Labour Day'], [iso(9, 30), 'Truth and Reconciliation Day'], [nth(10, 2), 'Thanksgiving'], [iso(11, 11), 'Remembrance Day'], [iso(12, 25), 'Christmas Day']];
}

async function hours() {
  await loadSettings(); if (screen !== 'hours') return;
  const d = structuredClone(S), err = h('p', null, 'You have changes to save'), save = h('div', { class: 'save', hidden: true, role: 'status' }, err, h('button', { class: 'btn', onclick: store }, 'Save changes'), h('button', { class: 'text', style: { color: '#fff' }, onclick: () => { dirty = false; draw(); } }, 'Undo'));
  const touch = () => { dirty = true; save.hidden = false; err.className = ''; err.textContent = 'You have changes to save'; };
  const num = (id, key, min, max) => h('input', { id, type: 'number', min, max, value: d[key], oninput: e => { d[key] = e.target.valueAsNumber; touch(); } });
  async function store() {
    try {
      const out = await putSettings(d); dirty = false; await draw(); toast('Saved. The website is up to date.');
      if (out.length) sheet('Saved, but check these', h('p', null, `${out.length} booking${out.length > 1 ? 's are' : ' is'} now outside open hours. Nothing was changed, so call the customers if you need to move them.`), people(out));
    } catch (e) { err.className = 'error'; err.textContent = e.message; }
  }
  // A row with an on/off tick and two times. `put` receives [start, end] or null.
  const range = (id, name, val, fallback, off, put) => {
    const row = h('div', { class: 'line2' });
    const fill = v => {
      const on = h('input', { id, type: 'checkbox', checked: !!v, onchange: () => { v = on.checked ? [...fallback] : null; put(v); fill(v); touch(); row.querySelector('input').focus(); } });
      const set = i => e => { v[i] = mins(e.target.value); touch(); };
      row.replaceChildren(h('label', { class: 'check' }, on, name), ...(v ? [timeIn(id + 'a', v[0], { 'aria-label': name + ' from', oninput: set(0) }), h('span', null, 'to'), timeIn(id + 'b', v[1], { 'aria-label': name + ' until', oninput: set(1) })] : [h('span', { class: 'soft' }, off)]));
    };
    fill(val); return row;
  };
  const svcBox = h('div'), svcs = () => svcBox.replaceChildren(h('div', { class: 'svc th' }, h('span', { style: { width: '22px' } }), h('span', null, 'Name'), h('span', null, 'Minutes'), h('span')), ...d.services.map((s, i) => h('div', { class: 'svc' },
    h('input', { id: 'so' + i, type: 'checkbox', checked: s.on, 'aria-label': `Offer ${s.name || 'this service'} online`, onchange: e => { s.on = e.target.checked; touch(); } }),
    h('input', { id: 'sn' + i, value: s.name, maxLength: 50, 'aria-label': 'Service name', oninput: e => { s.name = e.target.value; touch(); } }),
    h('input', { id: 'sm' + i, type: 'number', min: 5, max: 1440, step: 5, value: s.minutes, 'aria-label': 'Minutes', oninput: e => { s.minutes = e.target.valueAsNumber; touch(); } }),
    h('button', { class: 'x', 'aria-label': `Remove ${s.name}`, onclick: () => { d.services.splice(i, 1); touch(); svcs(); } }, '×'))));
  svcs();

  const datesBox = h('div', { class: 'dates' }), dates = () => {
    const y = +today.slice(0, 4), hol = [...holidays(y), ...holidays(y + 1)].filter(([x]) => x >= today && x <= addDays(today, 365) && !Object.hasOwn(d.special, x) && d.hours[weekday(x)]);
    const mine = Object.entries(d.special).filter(([x]) => x >= today).sort();
    datesBox.replaceChildren(...mine.map(([x, v]) => h('div', null, h('span', null, h('b', null, date(x, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })), v.note ? `, ${v.note}` : ''), h('span', null, v.hours ? `${time(v.hours[0])} to ${time(v.hours[1])}` : 'Closed'), h('button', { class: 'text', onclick: () => { delete d.special[x]; touch(); dates(); } }, 'Remove'))),
      ...hol.map(([x, n]) => h('div', null, h('span', null, date(x, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }), `, ${n}`), h('span', { class: 'soft' }, 'Open as usual'), h('button', { class: 'text', 'aria-label': `Close on ${n}`, onclick: () => { d.special[x] = { note: n, hours: null }; touch(); dates(); } }, 'Close'))),
      hol.length > 1 ? h('div', null, h('span', null), h('button', { class: 'btn line', onclick: () => { for (const [x, n] of hol) d.special[x] = { note: n, hours: null }; touch(); dates(); } }, 'Close on all holidays')) : '');
  };
  dates();
  const nd = h('input', { id: 'nd', type: 'date', min: today, 'aria-label': 'Date' }), cur = h('input', { id: 'cur', type: 'password', autocomplete: 'current-password', required: true }), nw = h('input', { id: 'nw', type: 'password', autocomplete: 'new-password', required: true, minLength: 10 }), perr = h('p', { class: 'error', role: 'alert' });

  main.replaceChildren(h('div', { class: 'bar' }, h('h1', null, 'Hours and booking rules')),
    h('label', { class: 'check' }, h('input', { id: 'paused', type: 'checkbox', checked: d.paused, onchange: e => { d.paused = e.target.checked; touch(); } }), 'Pause online booking (customers are asked to call)'),
    h('section', { class: 'set' }, h('h2', null, 'Weekly hours'), h('p', { class: 'soft' }, 'These show on the website and decide which times customers can book.'),
      h('div', null, [1, 2, 3, 4, 5, 6, 0].map(i => range('w' + i, DAYS[i], d.hours[i], [480, 990], 'Closed', v => { d.hours[i] = v; dates(); })), range('brk', 'Daily break', d.dailyBreak, [720, 750], 'No break', v => { d.dailyBreak = v; }))),
    h('section', { class: 'set' }, h('h2', null, 'Time slots'), h('div', { class: 'cols' },
      h('label', null, 'Offer a start time every', h('small', null, 'Minutes'), num('step', 'step', 5, 480)), h('label', null, 'Cars at the same time', h('small', null, 'How many bookings can overlap'), num('cap', 'capacity', 1, 50)),
      h('label', null, 'Shortest notice', h('small', null, 'Hours before the appointment'), num('notice', 'noticeHours', 0, 720)), h('label', null, 'Book up to', h('small', null, 'Days ahead'), num('max', 'maxDays', 1, 365)))),
    h('section', { class: 'set' }, h('h2', null, 'Services'), h('p', { class: 'soft' }, 'The length is how much of your day one booking takes up. Untick a service to stop offering it online.'), svcBox,
      h('div', null, h('button', { class: 'btn line', onclick: () => { d.services.push({ id: 's-' + uid(), name: '', minutes: 60, on: true }); touch(); svcs(); svcBox.lastChild.querySelectorAll('input')[1].focus(); } }, 'Add a service'))),
    h('section', { class: 'set' }, h('h2', null, 'Holidays and special days'), h('p', { class: 'soft' }, 'For shorter hours on one day, open it in the Schedule and choose “Change this day”.'), datesBox,
      h('div', { class: 'acts' }, h('div', { style: { width: '190px' } }, nd), h('button', { class: 'btn line', onclick: () => { if (nd.value >= today) { d.special[nd.value] = { note: '', hours: null }; nd.value = ''; touch(); dates(); } } }, 'Close on this date'))),
    save,
    h('section', { class: 'set' }, h('h2', null, 'Your account'), h('form', { class: 'cols', onsubmit: async e => { e.preventDefault(); perr.textContent = ''; try { await owner('POST', 'password', { current: cur.value, password: nw.value }); e.target.reset(); toast('Password changed. Other devices are signed out.'); } catch (x) { perr.textContent = x.message; } } },
      h('label', null, 'Current password', cur), h('label', null, 'New password', nw), h('div', { class: 'acts' }, h('button', { class: 'btn line' }, 'Change password'), h('button', { type: 'button', class: 'btn line', onclick: async () => { await owner('POST', 'logout', {}).catch(() => {}); dirty = false; S = null; gate(); } }, 'Sign out')), perr)));
}

gate();
