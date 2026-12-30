// Helpers shared by the booking pages and the owner page.
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') Object.assign(el.style, v);
    else if (k in el && k !== 'list' && !k.includes('-')) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter(x => x != null && x !== false));
  return el;
}
export const $ = s => document.querySelector(s);

export async function api(method, path, data, headers = {}) {
  let r;
  try {
    r = await fetch('/api/' + path, { method, headers: { ...(data ? { 'content-type': 'application/json' } : {}), ...headers }, body: data && JSON.stringify(data) });
  } catch { throw Object.assign(new Error('No connection. Check your internet and try again.'), { status: 0 }); }
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(b.error ?? 'Something went wrong. Please try again.'), { status: r.status, code: b.code });
  return b;
}

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const time = m => {
  const H = Math.floor(m / 60) % 24, M = m % 60;
  return `${H % 12 || 12}${M ? ':' + String(M).padStart(2, '0') : ''} ${H < 12 ? 'a.m.' : 'p.m.'}`;
};
const at = d => new Date(d + 'T00:00:00Z');
export const date = (d, o = { weekday: 'long', month: 'long', day: 'numeric' }) => at(d).toLocaleDateString('en-CA', { ...o, timeZone: 'UTC' });
export const shortDate = d => date(d, { weekday: 'short', month: 'short', day: 'numeric' });
export const addDays = (d, n) => new Date(+at(d) + n * 864e5).toISOString().slice(0, 10);
export const weekday = d => at(d).getUTCDay();
export const span = m => m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
export const car = b => [b.year, b.make, b.model].filter(Boolean).join(' ');

// Month calendar plus start times. ask(from, days) returns the /api/slots answer.
export function picker(root, { today, maxDays, ask, pick }) {
  const last = addDays(today, maxDays);
  let month = today.slice(0, 7), chosen = null, slot = null, run = 0, byDay = {}, looked = false;
  const cal = h('div', { class: 'cal' }), times = h('div', { class: 'times', 'aria-live': 'polite' });
  root.replaceChildren(cal, times);

  const step = n => { const d = at(month + '-01'); d.setUTCMonth(d.getUTCMonth() + n); month = d.toISOString().slice(0, 7); load(); };
  function draw(busy) {
    const first = month + '-01', end = addDays(first, 41);
    const cells = [];
    for (let i = 0; i < weekday(first); i++) cells.push(h('span'));
    for (let d = first; d <= end && d.startsWith(month); d = addDays(d, 1)) {
      const free = byDay[d]?.slots.length;
      cells.push(h('button', {
        type: 'button', disabled: !free, class: d === chosen ? 'on' : '', 'aria-pressed': String(d === chosen),
        'aria-label': date(d) + (free ? '' : ', not available'),
        onclick: () => { chosen = d; slot = null; pick(null); draw(); cal.querySelector('.on')?.focus(); },
      }, String(+d.slice(8))));
    }
    cal.replaceChildren(
      h('div', { class: 'calhead' },
        h('button', { type: 'button', class: 'arrow', 'aria-label': 'Previous month', disabled: month <= today.slice(0, 7), onclick: () => step(-1) }, '‹'),
        h('strong', null, date(first, { month: 'long', year: 'numeric' })),
        h('button', { type: 'button', class: 'arrow', 'aria-label': 'Next month', disabled: month >= last.slice(0, 7), onclick: () => step(1) }, '›')),
      h('div', { class: 'grid dow', 'aria-hidden': 'true' }, DAYS.map(d => h('span', null, d.slice(0, 3)))),
      h('div', { class: 'grid' + (busy ? ' busy' : '') }, cells));
    const list = byDay[chosen]?.slots ?? [];
    times.replaceChildren(
      busy ? h('p', { class: 'soft' }, 'Checking open times…')
        : !chosen ? h('p', { class: 'soft' }, Object.values(byDay).some(d => d.slots.length) ? 'Pick a day to see its open times.' : 'Nothing open this month. Try the next one.')
        : h('p', null, h('strong', null, date(chosen))),
      h('div', { class: 'slots' }, busy ? [] : list.map(t => h('button', {
        type: 'button', class: t === slot ? 'on' : '', 'aria-pressed': String(t === slot),
        onclick: () => { slot = t; draw(); times.querySelector('.on')?.focus(); pick({ date: chosen, start: t }); },
      }, time(t)))));
  }
  async function load() {
    const mine = ++run;
    byDay = {}; if (!chosen?.startsWith(month)) { chosen = null; slot = null; pick(null); }
    draw(true);
    const from = month + '-01' < today ? today : month + '-01';
    const days = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate() - +from.slice(8) + 1;
    try {
      const r = await ask(from, days);
      if (mine !== run) return;
      byDay = Object.fromEntries(r.days.map(d => [d.date, d]));
      if (chosen && !byDay[chosen]?.slots.includes(slot)) { slot = null; pick(null); }
      if (chosen && !byDay[chosen]?.slots.length) chosen = null;
      // On first load, skip ahead when this month is already full.
      if (!looked && !r.days.some(d => d.slots.length) && month < last.slice(0, 7)) { looked = true; return step(1); }
      looked = true; draw();
    } catch (e) {
      if (mine !== run) return;
      draw(); times.replaceChildren(h('p', { class: 'error' }, e.message), h('button', { type: 'button', class: 'btn line', onclick: load }, 'Try again'));
    }
  }
  load();
  return { reload: load };
}
