import { $, api, date, h, picker, time } from '/lib.js';

const form = $('#form'), err = $('#err');
let slot = null, cal = null, conf = null;
const service = () => form.elements.service?.value || '';
const serviceName = () => conf.services.find(s => s.id === service())?.name;

function summary() {
  $('#sum').replaceChildren(slot ? `${date(slot.date)} at ${time(slot.start)}` : 'Pick a day and time',
    h('span', null, service() ? serviceName() : 'No service picked yet'));
}
function showTimes() {
  slot = null; summary();
  cal = picker($('#picker'), {
    today: conf.today, maxDays: conf.maxDays,
    ask: (from, days) => api('GET', `slots?service=${encodeURIComponent(service())}&from=${from}&days=${days}`),
    pick: s => { slot = s; if (s) { err.textContent = ''; $('#late')?.remove(); } summary(); },
  });
}

try {
  conf = await api('GET', 'config');
  if (conf.paused || !conf.services.length) $('#closed').hidden = false;
  else {
    const want = new URLSearchParams(location.search).get('service');
    $('#services').append(...conf.services.map(s => h('label', null, h('input', { type: 'radio', name: 'service', value: s.id, checked: s.id === want, onchange: showTimes }), s.name)));
    form.hidden = false; summary();
    if (service()) showTimes();
  }
} catch (e) {
  $('#closed h2').textContent = 'Online booking isn’t available right now';
  $('#closed').hidden = false;
}

const stop = (msg, el) => { err.textContent = msg; if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'center' }); } };
form.addEventListener('submit', async e => {
  e.preventDefault(); err.textContent = ''; $('#late')?.remove();
  const f = form.elements;
  if (!service()) return stop('Please pick a service.', $('#services input'));
  if (!slot) return stop('Please pick a day and time.', $('#picker button:not(:disabled)'));
  for (const [id, msg] of [['year', 'Please add the vehicle year, such as 2015.'], ['make', 'Please add the make.'], ['model', 'Please add the model.'], ['name', 'Please add your name.'], ['phone', 'Please add your phone number.'], ['email', 'That email address doesn’t look right.']]) {
    if (!f[id].validity.valid || (f[id].required && !f[id].value.trim())) return stop(msg, f[id]);
  }
  const send = $('#send'); send.disabled = true; send.textContent = 'Booking…';
  const data = { ...Object.fromEntries(new FormData(form)), ...slot };
  try {
    const { token } = await api('POST', 'bookings', data);
    location.replace(`/booking/#${token}`);
    return;
  } catch (x) {
    if (x.code === 'taken') { await cal.reload(); $('#when').scrollIntoView(); $('#picker').after(h('p', { class: 'error', id: 'late', role: 'alert' }, x.message)); }
    else stop(x.message);
  }
  send.disabled = false; send.textContent = 'Book this time';
});
