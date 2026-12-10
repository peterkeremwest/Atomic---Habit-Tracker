// v0.2.9: cleaning schedule rules (public/js/choreplan.js)
import assert from 'node:assert/strict';
import * as P from '../public/js/choreplan.js';

const board = { start: '2026-12-14', people: [{ name: 'Kerem', mark: 'K', sub: 'k' }, { name: 'Kenzie', mark: 'Z', sub: null }] };
assert.equal(P.rotationWeek(board, '2026-12-13'), null);           // Sunday before Week 1
assert.equal(P.rotationWeek(board, '2026-12-14'), 1);
assert.equal(P.rotationWeek(board, '2026-12-20'), 1);              // Sunday still Week 1
assert.equal(P.rotationWeek(board, '2026-12-21'), 2);
assert.equal(P.rotationWeek(board, '2027-01-04'), 4);
assert.equal(P.rotationWeek(board, '2027-01-11'), 1);              // starts over
assert.equal(P.rotationWeek(board, '2027-03-15'), 2);              // across the DST change

const ch = (sec, who, extra = {}) => ({ id: 'si_' + sec, chore: { sec, who, day: null, week: null, ...extra } });
const mop = ch('turns', 1), fridge = ch('turns', 0);
assert.equal(P.whoFor(mop, board, '2026-12-16'), 1);   // Week 1: Kenzie mops
assert.equal(P.whoFor(fridge, board, '2026-12-16'), 0); // Kerem does the fridge
assert.equal(P.whoFor(mop, board, '2026-12-23'), 0);   // Week 2: swapped
assert.equal(P.whoFor(fridge, board, '2026-12-23'), 1);
assert.equal(P.whoFor(mop, board, '2026-12-09'), null); // before rotation
const tue = ch('days', 0, { day: 2 });
assert.ok(P.appliesOn(tue, board, '2026-12-15')); assert.ok(!P.appliesOn(tue, board, '2026-12-16'));
const deep2 = ch('deep', 0, { week: 2 });
assert.ok(!P.appliesOn(deep2, board, '2026-12-16')); assert.ok(P.appliesOn(deep2, board, '2026-12-23'));
assert.equal(P.periodFor(mop, '2026-12-17'), '2026-12-14');
assert.equal(P.periodFor(ch('daily', 0), '2026-12-17'), '2026-12-17');
assert.deepEqual(P.suggestMarks('Kerem', 'Kenzie'), ['K', 'Z']);
assert.deepEqual(P.suggestMarks('Ann', 'Bob'), ['A', 'B']);
assert.equal(P.meIndex(board, 'k'), 0);
assert.equal(P.meIndex(board, 'z', [{ sub: 'k' }, { sub: 'z' }]), 1);
assert.equal(P.meIndex(board, 'stranger', [{ sub: 'k' }]), null);
assert.equal(P.markOf(board, 'both'), 'KZ');

// the starter schedule: weeks 1 and 2 of the deep clean are 2 and 2; every chore is valid
const st = P.STARTER;
for (const w of [1, 2, 4]) for (const who of [0, 1]) assert.equal(st.filter(c => c.sec === 'deep' && c.week === w && c.who === who).length, 2, `week ${w} person ${who}`);
assert.equal(st.filter(c => c.sec === 'days').length, 2);
const chores = st.map((c, i) => ({ id: 'c' + i, order: i, chore: { ...c } }));
const rows = P.weekRows(chores, board, '2026-12-21');
assert.deepEqual(rows.map(r => r.sec), ['daily', 'days', 'weekly', 'turns', 'deep']);
assert.equal(rows.at(-1).label, 'DEEP CLEAN · WEEK 2');
assert.deepEqual(P.weekRows(chores, board, '2026-12-07').map(r => r.sec), ['daily', 'days', 'weekly']);
assert.equal(P.nextMonday('2026-12-09'), '2026-12-14');
assert.equal(P.nextMonday('2026-12-14'), '2026-12-14');
console.log('chore schedule tests passed');
