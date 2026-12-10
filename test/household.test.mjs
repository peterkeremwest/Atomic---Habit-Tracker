// v0.3.0: the board's per-day view of each person's events, to-dos and habits (public/js/household.js)
import assert from 'node:assert/strict';
import * as H from '../public/js/household.js';

const today = '2026-12-09';
const T = '2026-12-01T10:00:00.000Z';
const atom = f => ({ deletedAt: null, createdAt: T, updatedAt: T, order: 0, ...f });
const kerem = { idx: 0, name: 'Kerem', mine: true, logsFor: H.logIndex([{ atomId: 'h1', date: today, status: 'done' }]), atoms: [
  atom({ id: 'e1', kind: 'block', title: 'Dentist', date: today, start: '15:00', end: '16:00' }),
  atom({ id: 'e2', kind: 'block', title: 'Gym', repeat: { type: 'days', days: [3] }, start: '07:30', end: '08:30' }), // Wednesdays
  atom({ id: 't1', kind: 'task', title: 'Pay rent', dueDate: today, pairId: 'p1' }),
  atom({ id: 't2', kind: 'task', title: 'Undated', dueDate: null }),
  atom({ id: 'h1', kind: 'habit', title: 'Stretch', repeat: { type: 'daily' }, target: { kind: 'check' } }),
  atom({ id: 'l1', kind: 'list', title: 'Packing', items: [{ id: 'a', text: 'socks', done: false }] }),
  atom({ id: 'x', kind: 'task', title: 'Deleted', dueDate: today, deletedAt: T }),
] };
const kenzie = { idx: 1, name: 'Kenzie', mine: false, logsFor: H.logIndex([]), atoms: [
  atom({ id: 't9', kind: 'task', title: 'Pay rent', dueDate: today, pairId: 'p1', completedOn: today }),
  atom({ id: 'e9', kind: 'block', title: 'Work', date: today, start: '09:00', end: '17:00' }),
] };

assert.equal(H.shortTime('15:00'), '3p'); assert.equal(H.shortTime('07:30'), '7:30a'); assert.equal(H.shortTime('00:00'), '12a');

// Today view (not calendar): undated open to-dos show, events sorted by time
let d = H.dayOf(kerem, today, today);
assert.deepEqual(d.events.map(e => e.a.id), ['e2', 'e1']);
assert.deepEqual(d.tasks.map(t => t.a.id).sort(), ['t1', 't2']);
assert.deepEqual(d.habits.map(h => [h.a.id, h.done]), [['h1', true]]);
// calendar view: only to-dos due that day
d = H.dayOf(kerem, today, today, { calendar: true });
assert.deepEqual(d.tasks.map(t => t.a.id), ['t1']);
// a later Wednesday has the repeating event, a Thursday doesn't
assert.deepEqual(H.dayOf(kerem, '2026-12-16', today).events.map(e => e.a.id), ['e2']);
assert.deepEqual(H.dayOf(kerem, '2026-12-10', today).events, []);

// both people: the paired to-do shows once, for both, done only when both copies are done; checks go to the board's own copy
const hd = H.householdDay([kerem, kenzie], today, today, { calendar: true });
const rent = hd.tasks.filter(t => t.a.title === 'Pay rent');
assert.equal(rent.length, 1); assert.equal(rent[0].who, 'both'); assert.equal(rent[0].done, false); assert.equal(rent[0].mine, true); assert.equal(rent[0].a.id, 't1');
assert.deepEqual(hd.events.map(e => e.a.title), ['Gym', 'Work', 'Dentist']);

assert.deepEqual(H.listsOf(kerem).map(l => l.a.id), ['l1']);
console.log('household: ok');
