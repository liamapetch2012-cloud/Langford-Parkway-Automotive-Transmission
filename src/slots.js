// Pure scheduling rules. Dates are 'YYYY-MM-DD'; times are minutes after midnight, shop time.
export const ZONE = 'America/Vancouver';

export const DEFAULTS = {
  paused: false,
  hours: [null, [480, 990], [480, 990], [480, 990], [480, 990], [480, 990], null], // Sunday first
  dailyBreak: null,      // [start, end]
  step: 30,              // a start time is offered every N minutes
  capacity: 1,           // cars booked at the same time
  noticeHours: 12,       // shortest notice for an online booking
  maxDays: 60,           // how far ahead customers can book
  services: [
    { id: 'clutches', name: 'Clutch', minutes: 60, on: true },
    { id: 'transmissions', name: 'Transmission', minutes: 60, on: true },
    { id: 'engines', name: 'Engine', minutes: 60, on: true },
    { id: 'brakes', name: 'Brakes', minutes: 60, on: true },
    { id: 'maintenance', name: 'Maintenance', minutes: 60, on: true },
    { id: 'diagnostics', name: 'Diagnostics', minutes: 60, on: true },
  ],
  special: {},           // { date: { note, hours: [open, close] | null } }
  blocks: [],            // [{ id, date, start, end, note }]
};

export const validDate = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d)
  && !isNaN(Date.parse(d)) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
export const dayNo = d => Date.parse(d + 'T00:00:00Z') / 864e5;
export const addDays = (d, n) => new Date((dayNo(d) + n) * 864e5).toISOString().slice(0, 10);
export const weekday = d => new Date(d + 'T00:00:00Z').getUTCDay();

export function shopNow(at = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minute: +p.hour * 60 + +p.minute };
}

export const hoursOn = (s, date) => Object.hasOwn(s.special, date) ? s.special[date].hours : s.hours[weekday(date)];

export function closedTimes(s, date) {
  const out = s.blocks.filter(b => b.date === date).map(b => [b.start, b.end]);
  if (s.dailyBreak) out.push(s.dailyBreak);
  return out;
}

// Does this time sit inside opening hours and clear of breaks and blocked time?
export function shopOpen(s, date, start, minutes) {
  const h = hoursOn(s, date), end = start + minutes;
  return !!h && start >= h[0] && end <= h[1] && !closedTimes(s, date).some(([a, b]) => start < b && end > a);
}

// Most cars booked at any one moment of the period.
export function peak(bookings, start, end) {
  const pts = [start, ...bookings.map(b => b.start).filter(t => t > start && t < end)];
  return Math.max(...pts.map(p => bookings.filter(b => b.start <= p && b.start + b.minutes > p).length));
}

// Start times a customer may pick. `bookings` holds only that day's bookings that take up room.
export function freeSlots(s, date, minutes, bookings, now) {
  const h = hoursOn(s, date), ahead = dayNo(date) - dayNo(now.date);
  if (s.paused || !h || ahead < 0 || ahead > s.maxDays) return [];
  const out = [];
  for (let t = h[0]; t + minutes <= h[1]; t += s.step) {
    if (ahead * 1440 + t < now.minute + s.noticeHours * 60) continue;
    if (shopOpen(s, date, t, minutes) && peak(bookings, t, t + minutes) < s.capacity) out.push(t);
  }
  return out;
}
