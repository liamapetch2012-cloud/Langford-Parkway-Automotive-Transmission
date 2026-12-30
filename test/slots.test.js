import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, freeSlots, hoursOn, peak, shopNow, shopOpen, validDate } from '../src/slots.js';

const now = { date: '2027-01-04', minute: 600 }; // Monday 10 a.m.
const s = x => ({ ...structuredClone(DEFAULTS), noticeHours: 0, ...x });

test('a normal day runs from opening until the last job that fits before closing', () => {
  const f = freeSlots(s(), '2027-01-05', 60, [], now);
  assert.equal(f[0], 480); assert.equal(f.at(-1), 930);
});
test('weekends, holidays, pauses, past days and far-off days offer nothing', () => {
  assert.deepEqual(freeSlots(s(), '2027-01-09', 60, [], now), []);
  assert.deepEqual(freeSlots(s({ special: { '2027-01-05': { hours: null } } }), '2027-01-05', 60, [], now), []);
  assert.deepEqual(freeSlots(s({ paused: true }), '2027-01-05', 60, [], now), []);
  assert.deepEqual(freeSlots(s(), '2027-01-01', 60, [], now), []);
  assert.deepEqual(freeSlots(s({ maxDays: 7 }), '2027-01-12', 60, [], now), []);
});
test('special hours can open a normally closed day', () => {
  const x = s({ special: { '2027-01-09': { hours: [600, 720] } } });
  assert.deepEqual(hoursOn(x, '2027-01-09'), [600, 720]);
  assert.deepEqual(freeSlots(x, '2027-01-09', 60, [], now), [600, 630, 660]);
});
test('notice counts across days', () => {
  assert.equal(freeSlots(s({ noticeHours: 24 }), '2027-01-05', 60, [], now)[0], 600);
  assert.equal(freeSlots(s(), '2027-01-04', 60, [], now)[0], 600);
});
test('bookings, breaks and blocked time remove overlapping starts', () => {
  const f = freeSlots(s({ dailyBreak: [720, 750], blocks: [{ date: '2027-01-05', start: 900, end: 990 }] }), '2027-01-05', 60, [{ start: 540, minutes: 60 }], now);
  assert.deepEqual(f, [480, 600, 630, 660, 750, 780, 810, 840]);
});
test('capacity counts cars at the same moment, not cars in the period', () => {
  const b = [{ start: 480, minutes: 60 }, { start: 540, minutes: 60 }];
  assert.equal(peak(b, 480, 600), 1);
  assert.ok(freeSlots(s({ capacity: 2 }), '2027-01-05', 120, b, now).includes(480));
});
test('dates and shop clock', () => {
  assert.ok(validDate('2028-02-29')); assert.ok(!validDate('2027-02-29')); assert.ok(!validDate('x'));
  assert.equal(shopNow(new Date('2027-07-01T06:30:00Z')).date, '2027-06-30');
  assert.ok(!shopOpen(s(), '2027-01-05', 960, 60));
});
