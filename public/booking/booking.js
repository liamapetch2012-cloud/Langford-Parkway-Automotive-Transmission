import { $, addDays, api, car, date, h, picker, time } from '/lib.js';

const main = $('#main'), head = { 'x-booking': location.hash.slice(1) };
const HEADS = { booked: 'You’re booked in', in_shop: 'Your vehicle is in the shop', done: 'All done', no_show: 'You missed this booking', cancelled: 'This booking is cancelled' };

function calendarFile(b) {
  // Times without a zone: calendars show them as local clock time, which is what the shop uses.
  const at = m => (m >= 1440 ? addDays(b.date, 1) : b.date).replaceAll('-', '') + 'T' + String(Math.floor(m / 60) % 24).padStart(2, '0') + String(m % 60).padStart(2, '0') + '00';
  const esc = s => s.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');
  const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Langford Parkway Automotive//Booking//EN', 'BEGIN:VEVENT', `UID:${b.ref}@langford-parkway`,
    'DTSTAMP:' + new Date().toISOString().replace(/[-:]|\.\d+/g, ''), 'DTSTART:' + at(b.start), 'DTEND:' + at(b.start + b.minutes),
    'SUMMARY:' + esc(`${b.service} at Langford Parkway Automotive`), 'LOCATION:' + esc('868 Langford Pkwy, Victoria, BC'),
    'DESCRIPTION:' + esc(`Booking ${b.ref}. Call 250-478-4222 with questions.`), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/calendar' })), download: b.ref + '.ics' });
  document.body.append(a); a.click(); a.remove();
}

async function show(note) {
  let b;
  try { b = await api('GET', 'booking', null, head); }
  catch (e) { return main.replaceChildren(h('div', null, h('h1', null, 'We can’t open this booking'), h('p', null, e.message)), h('div', { class: 'acts' }, h('a', { class: 'btn', href: '/book/' }, 'Make a new booking'))); }
  const link = h('input', { id: 'link', value: location.href, readOnly: true, 'aria-label': 'Link to your booking', onfocus: e => e.target.select() });
  const msg = h('p', { class: 'error', role: 'alert' });
  const move = h('section', { hidden: true }), acts = h('div', { class: 'acts' });

  main.replaceChildren(
    h('div', null, h('h1', null, HEADS[b.status]), note && h('p', { role: 'status' }, note)),
    h('div', { class: 'ticket' + (b.status === 'cancelled' || b.status === 'no_show' ? ' off' : '') },
      h('strong', null, `${date(b.date)}, ${time(b.start)}`), h('span', null, '868 Langford Pkwy, Victoria, BC, beside Walmart'),
      h('dl', null, h('dt', null, 'Booking'), h('dd', null, b.ref), h('dt', null, 'Service'), h('dd', null, b.service), h('dt', null, 'Vehicle'), h('dd', null, car(b)), h('dt', null, 'Name'), h('dd', null, b.name),
        h('dt', null, 'Plan'), h('dd', null, b.stay === 'wait' ? 'You’d like to wait' : 'Leaving the vehicle'))),
    b.canChange && h('section', null, h('h2', null, 'Save this page’s link'), h('p', { class: 'soft' }, 'It’s the only way back to your booking online. Anyone with it can change the booking, so keep it to yourself.'),
      h('div', { class: 'copy' }, link, h('button', { class: 'btn', onclick: async e => { link.select(); try { await navigator.clipboard.writeText(link.value); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Press copy'; } } }, 'Copy link'))),
    acts, msg, move);

  if (b.canChange) {
    acts.append(
      h('button', { class: 'btn', onclick: () => calendarFile(b) }, 'Add to my calendar'),
      h('button', { class: 'btn line', onclick: async () => {
        msg.textContent = '';
        let slot = null; const conf = await api('GET', 'config').catch(e => { msg.textContent = e.message; });
        if (!conf) return;
        if (conf.paused) { msg.textContent = 'Changes online are paused. Please call 250-478-4222.'; return; }
        const box = h('div', { class: 'picker' }), say = h('p'), late = h('p', { class: 'error', role: 'alert' });
        const go = h('button', { class: 'btn', disabled: true, onclick: async () => {
          go.disabled = true;
          try { await api('POST', 'booking/move', slot, head); scrollTo(0, 0); show('Your new time is saved.'); }
          catch (e) { late.textContent = e.message; cal.reload(); }
        } }, 'Move my booking');
        move.replaceChildren(h('h2', null, 'Pick a new time'), box, late, h('div', { class: 'summary', style: { marginTop: '28px' } }, say, go));
        say.textContent = 'Pick a day and time';
        const cal = picker(box, { today: conf.today, maxDays: conf.maxDays, ask: (f, d) => api('GET', `slots?from=${f}&days=${d}`, null, head), pick: s => { slot = s; go.disabled = !s; if (s) late.textContent = ''; say.textContent = s ? `${date(s.date)} at ${time(s.start)}` : 'Pick a day and time'; } });
        move.hidden = false; move.scrollIntoView();
      } }, 'Change the time'),
      h('button', { class: 'btn line', onclick: async e => {
        const el = e.target;
        if (el.dataset.sure) { try { await api('POST', 'booking/cancel', {}, head); scrollTo(0, 0); show('The shop can see that you’re not coming.'); } catch (x) { msg.textContent = x.message; } return; }
        el.dataset.sure = 1; el.textContent = 'Yes, cancel my booking';
      } }, 'Cancel booking'));
  } else if (b.status === 'cancelled') acts.append(h('a', { class: 'btn', href: '/book/' }, 'Book again'));
  else acts.append(h('a', { class: 'btn', href: 'tel:+12504784222' }, 'Call the shop'));
}
addEventListener('hashchange', () => location.reload());
show();
