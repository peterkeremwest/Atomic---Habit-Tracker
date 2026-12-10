// v0.3.0: the fridge board's household read (GET /shared/household) and the opt-in switch.
import assert from 'node:assert/strict';
import { makeHandler } from '../backend/src/shared/shared.js';
import { fakeDdb } from './fake-ddb.mjs';

const ddb = fakeDdb();
const h = makeHandler(ddb, 'AtomicTable');
const USERS = { kerem: { sub: 'sub-k', email: 'kerem@example.com' }, kenzie: { sub: 'sub-z', email: 'kenzie@example.com' }, eve: { sub: 'sub-e', email: 'eve@example.com' } };
const call = async (who, method, path, body) => {
  const r = await h({ rawPath: path, body: body && JSON.stringify(body), requestContext: { http: { method }, authorizer: { jwt: { claims: USERS[who] } } } });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
const T = '2026-12-09T10:00:00.000Z';
const today = new Date().toISOString().slice(0, 10);
const old = new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10);
const LIST = 'sl_22222222-home';

// Kerem and Kenzie share a list
await call('kerem', 'POST', '/shared/lists', { id: LIST, title: 'Groceries', updatedAt: T });
const { body: { code } } = await call('kerem', 'POST', `/shared/lists/${LIST}/invite`);
await call('kenzie', 'POST', '/shared/join', { code, displayName: 'Kenzie' });

// Kenzie's own items, written the way the data clerk writes them
const row = (sk, data) => ddb.rows.set(`USER#sub-z|${sk}`, { pk: 'USER#sub-z', sk, store: sk.startsWith('LOG') ? 'logs' : 'atoms', updatedAt: T, syncedAt: T, data });
const atom = (id, f) => row(`ATOM#${id}`, { id, sourceApp: 'atomic', createdAt: T, updatedAt: T, deletedAt: null, note: 'private note', elementId: 'el_x', ...f });
atom('a1', { kind: 'block', title: 'Dentist', date: today, start: '15:00', end: '16:00' });
atom('a2', { kind: 'task', title: 'Pay rent', dueDate: today, completedOn: null, pairId: 'p1' });
atom('a3', { kind: 'habit', title: 'Stretch', repeat: { type: 'daily' }, target: { kind: 'check' } });
atom('a4', { kind: 'expense', title: 'Budget', items: [{ id: 'x', text: 'rent', cents: 100 }] });
atom('a5', { kind: 'task', title: 'Old thing', completedOn: old });
atom('a6', { kind: 'list', title: 'Packing', items: [{ id: 'li_1', text: 'socks', done: false, link: 'https://x.y' }] });
atom('a7', { kind: 'task', title: 'Gone', deletedAt: T });
row(`LOG#a3|${today}`, { id: `a3|${today}`, atomId: 'a3', date: today, status: 'done', count: 0, updatedAt: T });
row(`LOG#a3|${old}`, { id: `a3|${old}`, atomId: 'a3', date: old, status: 'done', count: 0, updatedAt: T });

// sharing is off by default: Kerem sees Kenzie's name, nothing else
let r = await call('kerem', 'GET', '/shared/household');
assert.equal(r.status, 200); assert.equal(r.body.sharing, false);
assert.deepEqual(r.body.people, [{ sub: 'sub-z', name: 'Kenzie', sharing: false, atoms: [], logs: [] }]);

// Kenzie turns it on (only true turns it on)
r = await call('kenzie', 'POST', '/shared/household/share', { on: 'yes' }); assert.deepEqual(r.body, { sharing: false });
r = await call('kenzie', 'POST', '/shared/household/share', { on: true }); assert.deepEqual(r.body, { sharing: true });
r = await call('kenzie', 'GET', '/shared/household'); assert.equal(r.body.sharing, true);

r = await call('kerem', 'GET', '/shared/household');
const z = r.body.people[0];
assert.equal(z.sharing, true);
assert.deepEqual(z.atoms.map(a => a.id).sort(), ['a1', 'a2', 'a3', 'a6']); // no expense, nothing old or deleted
assert.ok(z.atoms.every(a => !('note' in a) && !('elementId' in a)));
assert.equal(z.atoms.find(a => a.id === 'a2').pairId, 'p1');
assert.deepEqual(z.atoms.find(a => a.id === 'a6').items, [{ id: 'li_1', text: 'socks', done: false }]);
assert.deepEqual(z.logs, [{ id: `a3|${today}`, atomId: 'a3', date: today, status: 'done', count: 0 }]);

// a stranger shares no list with Kenzie: sees nobody
r = await call('eve', 'GET', '/shared/household'); assert.deepEqual(r.body.people, []);

// Kenzie leaves the list: Kerem no longer sees her
await call('kenzie', 'POST', `/shared/lists/${LIST}/leave`);
r = await call('kerem', 'GET', '/shared/household'); assert.deepEqual(r.body.people, []);

// turning it off hides everything again
await call('kenzie', 'POST', '/shared/household/share', { on: false });
r = await call('kenzie', 'GET', '/shared/household'); assert.equal(r.body.sharing, false);
console.log('household backend: ok');
