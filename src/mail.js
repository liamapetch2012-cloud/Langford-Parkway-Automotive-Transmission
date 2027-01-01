// Booking emails. They stay off until FROM_EMAIL and the EMAIL binding are set up (see README).
import { weekday } from './slots.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const longDate = d => `${DAYS[weekday(d)]}, ${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8)}`;
export const clock12 = m => `${(Math.floor(m / 60) + 11) % 12 + 1}:${String(m % 60).padStart(2, '0')} ${m % 1440 < 720 ? 'a.m.' : 'p.m.'}`;
const when = b => `${longDate(b.date)} at ${clock12(b.start)}`;

const SHOP = { new: 'New booking', moved: 'Booking moved', cancelled: 'Booking cancelled' };
const YOU = { new: 'You’re booked in', moved: 'Your booking has moved', cancelled: 'Your booking is cancelled' };

export function shopMail(kind, b, origin, before) {
  return {
    subject: `${SHOP[kind]}: ${b.service_name}, ${when(b)}`,
    text: [
      `${SHOP[kind]} (${b.ref})`, '',
      `When: ${when(b)}`, before ? `It was: ${when(before)}` : null,
      `Service: ${b.service_name}`, `Vehicle: ${[b.year, b.make, b.model].filter(Boolean).join(' ')}`,
      `Name: ${b.name}`, `Phone: ${b.phone}`, b.email ? `Email: ${b.email}` : null,
      `Plan: ${b.stay === 'wait' ? 'would like to wait' : 'leaving the vehicle'}`,
      b.issue ? `Noticing: ${b.issue}` : null, '', `Open the schedule: ${origin}/owner/`,
    ].filter(x => typeof x === 'string').join('\n'),
  };
}

// Anyone can type any address into the form, so this repeats nothing they typed.
export function customerMail(kind, b, origin, token) {
  return {
    subject: `${YOU[kind]}: Langford Parkway Automotive & Transmission`,
    text: [
      `${YOU[kind]}.`, '', `${b.service_name}, ${when(b)}`, `Booking ${b.ref}`, '868 Langford Pkwy, Victoria, BC, beside Walmart', '',
      ...(kind === 'cancelled' ? [`Book again: ${origin}/book/`]
        : ['See, move or cancel your booking:', `${origin}/booking/#${token}`, 'Anyone with this link can change the booking, so keep it to yourself.']),
      '', 'Questions? Call 250-478-4222.', 'If you didn’t make this booking, please call and let us know.',
    ].join('\n'),
  };
}

// Never throws: the booking is already saved, and it also shows on the owner page.
export async function sendMail(env, kind, b, { origin, token, before }) {
  if (!env.EMAIL || !env.FROM_EMAIL) return [];
  const from = { email: env.FROM_EMAIL, name: 'Langford Parkway bookings' }, jobs = [];
  if (env.SHOP_EMAIL) jobs.push(['shop', { from, to: env.SHOP_EMAIL, ...shopMail(kind, b, origin, before) }]);
  if (env.CUSTOMER_EMAILS === 'on' && b.email) jobs.push(['customer', { from, to: b.email, ...customerMail(kind, b, origin, token) }]);
  return Promise.all(jobs.map(async ([who, mail]) => {
    try { await env.EMAIL.send(mail); return { who, ok: true }; }
    catch (e) { console.error(`Booking email to ${who} failed for ${b.ref}:`, e?.code ?? e?.name ?? 'error'); return { who, ok: false }; }
  }));
}
