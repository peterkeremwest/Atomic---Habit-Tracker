// v0.2.9: the shared clerk keeps cleaning-schedule details (board, chore, check) and nothing else.
import assert from 'node:assert/strict';
import { makeHandler } from '../backend/src/shared/shared.js';
import { fakeDdb } from './fake-ddb.mjs';

const h = makeHandler(fakeDdb(), 'AtomicTable');
const ev = (sub, method, path, body, qs) => ({
  rawPath: path, queryStringParameters: qs, body: body && JSON.stringify(body),
  requestContext: { http: { method }, authorizer: { jwt: { claims: { sub, email: sub + '@x.com' } } } },
});
const call = async (...a) => { const r = await h(ev(...a)); return { status: r.statusCode, body: JSON.parse(r.body) }; };
const T = n => new Date(Date.UTC(2026, 11, 9, 12, n)).toISOString();
const LIST = 'sl_chores-1234';
const base = (id, n, extra) => ({ id, text: 'x', done: false, order: 0, updatedAt: T(n), ...extra });

let r = await call('kerem', 'POST', '/shared/lists', { id: LIST, title: 'Cleaning', updatedAt: T(1) });
assert.equal(r.status, 200);
r = await call('kerem', 'GET', '/shared'); assert.deepEqual(r.body.features, ['chores']);

r = await call('kerem', 'POST', '/shared/items/batch', { listId: LIST, records: [
  base('cb_1', 2, { kind: 'board', board: { start: '2026-12-14', people: [{ name: 'Kerem', mark: 'k', sub: 'kerem' }, { name: 'Kenzie', mark: 'Z', sub: 'stranger' }, { name: 'third' }] } }),
  base('si_c1', 2, { text: 'Mop all hard floors', kind: 'chore', chore: { sec: 'turns', room: 'Whole apartment', who: 1, day: null, week: null, extra: 'no' } }),
  base('si_c2', 2, { kind: 'chore', chore: { sec: 'days', who: 0, day: 9, week: 7 } }),
  base('si_c3', 2, { kind: 'chore', chore: { sec: 'nonsense', who: 0 } }),
  base('ck_si_c1_2026-12-14', 3, { kind: 'check', of: 'si_c1', period: '2026-12-14', on: '2026-12-16', done: true, doneAt: T(3) }),
  base('ck_bad', 3, { kind: 'check', of: 'si_c1', period: 'monday' }),
] });
assert.equal(r.body.saved.length, 6);
r = await call('kerem', 'GET', '/shared');
const by = Object.fromEntries(r.body.items.map(i => [i.id, i]));
assert.deepEqual(by.cb_1.board, { start: '2026-12-14', people: [{ name: 'Kerem', mark: 'K', sub: 'kerem' }, { name: 'Kenzie', mark: 'Z', sub: null }] });
assert.deepEqual(by['si_c1'].chore, { sec: 'turns', room: 'Whole apartment', who: 1, day: null, week: null });
assert.deepEqual(by['si_c2'].chore, { sec: 'days', room: '', who: 0, day: null, week: null });
assert.equal(by['si_c3'].kind, undefined); // unknown section: kept as a plain item
const ck = by['ck_si_c1_2026-12-14'];
assert.equal(ck.kind, 'check'); assert.equal(ck.of, 'si_c1'); assert.equal(ck.on, '2026-12-16'); assert.equal(ck.doneBy, 'kerem');
assert.equal(by.ck_bad.kind, undefined);
console.log('chore backend tests passed');
