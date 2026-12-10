// v0.3.0: the Alexa clerk turns voice intents into Atomic records the app already understands.
import assert from 'node:assert/strict';
import { makeHandler as sharedClerk } from '../backend/src/shared/shared.js';
import { makeHandler, score, parseDate, parseTime } from '../backend/src/alexa/alexa.js';
import { fakeDdb } from './fake-ddb.mjs';

const ddb = fakeDdb();
const SKILL = 'amzn1.ask.skill.test';
const NOW = new Date('2026-12-09T20:00:00Z'); // noon, Wednesday Dec 9, in San Diego
const alexa = makeHandler({ ddb, table: 'AtomicTable', skillId: SKILL, findOwner: async () => 'kerem', now: () => NOW });

// ---- the household: Kerem owns a shared Groceries list and the cleaning list; Kenzie joined both ----
const sh = sharedClerk(ddb, 'AtomicTable');
const ev = (sub, path, body) => ({ rawPath: path, body: JSON.stringify(body), requestContext: { http: { method: 'POST' }, authorizer: { jwt: { claims: { sub, email: sub + '@x.com' } } } } });
const post = async (sub, path, body) => JSON.parse((await sh(ev(sub, path, body))).body);
for (const [id, title] of [['sl_groceries-1', 'Groceries'], ['sl_cleaning-1', 'Cleaning']]) {
  await post('kerem', '/shared/lists', { id, title, updatedAt: NOW.toISOString(), displayName: 'Kerem' });
  const { code } = await post('kerem', `/shared/lists/${id}/invite`, {});
  await post('kenzie', '/shared/join', { code, displayName: 'Kenzie' });
}
await post('kerem', '/shared/items/batch', { listId: 'sl_groceries-1', records: [{ id: 'si_eggs', text: 'Eggs', done: false, order: 1, updatedAt: NOW.toISOString() }] });
// Kenzie has a personal checklist
ddb.rows.set('USER#kenzie|ATOM#atom_pack', { pk: 'USER#kenzie', sk: 'ATOM#atom_pack', updatedAt: '2026-12-01T00:00:00.000Z', data: { id: 'atom_pack', kind: 'list', title: 'Packing', items: [{ id: 'li_1', text: 'Charger', done: false }], completedOn: null, deletedAt: null, updatedAt: '2026-12-01T00:00:00.000Z' } });

let n = 0;
const say = async (intent, slots = {}, attributes) => {
  const r = await alexa({
    version: '1.0', session: { application: { applicationId: SKILL }, attributes },
    context: { System: { application: { applicationId: SKILL } } },
    request: { type: 'IntentRequest', requestId: 'r' + n++, intent: { name: intent, slots: Object.fromEntries(Object.entries(slots).map(([k, v]) => [k, { name: k, value: v }])) } },
  });
  return { text: r.response.outputSpeech.ssml.replace(/<\/?speak>/g, ''), end: r.response.shouldEndSession, attributes: r.sessionAttributes };
};
const atoms = sub => [...ddb.rows.values()].filter(r => r.pk === `USER#${sub}` && r.sk.startsWith('ATOM#')).map(r => r.data);
const sharedItems = id => [...ddb.rows.values()].filter(r => r.pk === `LIST#${id}` && r.sk.startsWith('ITEM#')).map(r => r.data);

// ---- matching helpers ----
assert.ok(score('groceries', 'Groceries') === 1);
assert.ok(score('the grocery list', 'Groceries') === 1);
assert.ok(score('dentist', 'Dentist appointment') >= 0.5);
assert.equal(score('milk', 'Packing'), 0);
assert.equal(parseDate('2026-12-12', '2026-12-09'), '2026-12-12');
assert.equal(parseDate('2026-W51', '2026-12-09'), '2026-12-14');
assert.equal(parseDate('2026-W50-WE', '2026-12-09'), '2026-12-12');
assert.equal(parseTime('EV'), '18:00');

// ---- a request from another skill is refused ----
await assert.rejects(() => alexa({ context: { System: { application: { applicationId: 'amzn1.ask.skill.other' } } }, request: { type: 'LaunchRequest' } }));

// ---- to-dos: for one person, for both, and asking when nobody was named ----
let r = await say('AddTaskIntent', { task: 'take out the trash', who: "Kenzie's", date: '2026-12-10' });
assert.match(r.text, /Added take out the trash to Kenzie's to-dos for tomorrow/);
let t = atoms('kenzie').find(a => a.kind === 'task');
assert.equal(t.title, 'Take out the trash'); assert.equal(t.dueDate, '2026-12-10'); assert.equal(atoms('kerem').length, 0);

r = await say('AddTaskIntent', { task: 'pay rent', who: 'both of us' });
assert.match(r.text, /your to-dos\.$/);
const rentK = atoms('kerem').find(a => a.title === 'Pay rent'), rentZ = atoms('kenzie').find(a => a.title === 'Pay rent');
assert.ok(rentK.pairId && rentK.pairId === rentZ.pairId); assert.equal(rentK.dueDate, null);

r = await say('AddTaskIntent', { task: 'call the landlord', who: 'me' });
assert.equal(r.end, false); assert.match(r.text, /Who's it for: Kerem, Kenzie, or both\?/);
r = await say('FollowUpIntent', { who: 'Kerem' }, r.attributes);
assert.match(r.text, /Added call the landlord to Kerem's to-dos/);
assert.ok(atoms('kerem').some(a => a.title === 'Call the landlord'));

// finishing a "both" to-do finishes both copies, and logs the day like the app does
r = await say('CompleteTaskIntent', { task: 'rent' });
assert.match(r.text, /Done: Pay rent, for both of you/);
assert.equal(atoms('kerem').find(a => a.title === 'Pay rent').completedOn, '2026-12-09');
assert.equal(atoms('kenzie').find(a => a.title === 'Pay rent').completedOn, '2026-12-09');
assert.ok(ddb.rows.get(`USER#kenzie|LOG#${rentZ.id}|2026-12-09`).data.status === 'done');

// ---- lists: shared, several at once, personal, removing and reading back ----
r = await say('AddToListIntent', { item: 'milk and bread', list: 'grocery' });
assert.match(r.text, /Added milk and bread to the Groceries list/);
const g = sharedItems('sl_groceries-1').filter(i => !i.deletedAt).map(i => i.text);
assert.deepEqual(g.sort(), ['Bread', 'Eggs', 'Milk']);
assert.ok(sharedItems('sl_groceries-1').every(i => i.syncedAt === undefined)); // data only; the row carries syncedAt
assert.ok([...ddb.rows.values()].filter(x => x.pk === 'LIST#sl_groceries-1' && x.data?.text === 'Milk')[0].syncedAt);

r = await say('AddToListIntent', { item: 'sunscreen', list: 'packing' });
assert.match(r.text, /Added sunscreen to the Packing list/);
assert.deepEqual(atoms('kenzie').find(a => a.id === 'atom_pack').items.map(i => i.text), ['Charger', 'Sunscreen']);

r = await say('AddToListIntent', { item: 'nails', list: 'hardware' });
assert.match(r.text, /couldn't find a list called hardware\. Your lists are Groceries, Cleaning and Packing/);

r = await say('AddToListIntent', { item: 'butter' }); // no list said: the grocery list
assert.match(r.text, /Groceries/);

r = await say('RemoveFromListIntent', { item: 'eggs', list: 'groceries' });
assert.match(r.text, /Removed Eggs from the Groceries list/);
assert.ok(sharedItems('sl_groceries-1').find(i => i.id === 'si_eggs').deletedAt);

r = await say('RemoveFromListIntent', { item: 'charger' }); // no list said: found anywhere
assert.match(r.text, /Removed Charger from the Packing list/);

r = await say('ReadListIntent', { list: 'groceries' });
assert.match(r.text, /has 3 things: /); assert.match(r.text, /Milk/); assert.doesNotMatch(r.text, /Eggs/);

// the cleaning schedule's own items never show up as list items
await post('kerem', '/shared/items/batch', { listId: 'sl_cleaning-1', records: [{ id: 'si_c1', text: 'Mop', kind: 'chore', chore: { sec: 'turns', who: 0 }, done: false, order: 1, updatedAt: NOW.toISOString() }] });
r = await say('ReadListIntent', { list: 'cleaning' });
assert.match(r.text, /is empty/);

// ---- events: add (asks for a time), move, rename, cancel ----
r = await say('AddEventIntent', { event: 'dinner with mom', date: '2026-12-11', who: 'both' });
assert.equal(r.end, false); assert.match(r.text, /What time is dinner with mom\?/);
r = await say('FollowUpIntent', { time: '19:00' }, r.attributes);
assert.match(r.text, /Added dinner with mom Friday from 7 PM to 8 PM, for both of you/);
const dK = atoms('kerem').find(a => a.kind === 'block');
assert.deepEqual([dK.title, dK.date, dK.start, dK.end], ['Dinner with mom', '2026-12-11', '19:00', '20:00']);

r = await say('AddEventIntent', { event: 'dentist', time: '15:30', endTime: '16:15', who: 'Kenzie', date: '2026-12-14' });
assert.match(r.text, /Added dentist Monday from 3:30 PM to 4:15 PM, for Kenzie/);

r = await say('MoveEventIntent', { event: 'dinner', time: '20:00' });
assert.match(r.text, /Moved Dinner with mom to Friday at 8 PM/);
for (const sub of ['kerem', 'kenzie']) { const d = atoms(sub).find(a => a.title === 'Dinner with mom'); assert.equal(d.start, '20:00'); assert.equal(d.end, '21:00'); }

r = await say('MoveEventIntent', { event: 'dentist' });
assert.equal(r.end, false);
r = await say('FollowUpIntent', { date: '2026-12-22' }, r.attributes);
assert.match(r.text, /Moved Dentist to Tuesday, December 22 at 3:30 PM/);
assert.equal(atoms('kenzie').find(a => a.title === 'Dentist').end, '16:15');

r = await say('RenameEventIntent', { event: 'dinner with mom', newName: 'dinner at grandma' });
assert.match(r.text, /Renamed Dinner with mom to dinner at grandma/);
assert.equal(atoms('kenzie').find(a => a.kind === 'block' && a.pairId).title, 'Dinner at grandma');

r = await say('CancelEventIntent', { event: 'dinner at grandma' });
assert.match(r.text, /Removed Dinner at grandma on Friday from the calendar/);
assert.ok(atoms('kerem').find(a => a.title === 'Dinner at grandma').deletedAt);
assert.ok(atoms('kenzie').find(a => a.title === 'Dinner at grandma').deletedAt);

r = await say('CancelEventIntent', { event: 'piano lesson' });
assert.match(r.text, /couldn't find an upcoming event called piano lesson/);

// every record the clerk wrote carries what a device's next pull needs
for (const row of ddb.rows.values()) if (row.data?.addedBy === 'alexa') { assert.ok(row.syncedAt); assert.equal(row.store, 'atoms'); assert.equal(row.updatedAt, row.data.updatedAt); }
console.log('alexa backend tests passed');

// ---- Alexa sometimes picks the wrong one of two similar sentences: each tries the other ----
await say('AddToListIntent', { item: 'paper towels', list: 'groceries' });
r = await say('CancelEventIntent', { event: 'paper towels' });
assert.match(r.text, /Removed Paper towels from the Groceries list/);
await say('AddEventIntent', { event: 'haircut', time: '10:00', who: 'Kerem', date: '2026-12-12' });
r = await say('RemoveFromListIntent', { item: 'haircut' });
assert.match(r.text, /Removed Haircut on Saturday from the calendar/);
console.log('alexa fallback tests passed');
