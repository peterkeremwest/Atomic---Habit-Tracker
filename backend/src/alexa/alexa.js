// Atomic's Alexa clerk (v0.3.0): the Lambda behind the "atomic base" Alexa skill.
// Alexa turns speech into an intent with slots ("AddTaskIntent", task = "take out the trash", who = "Kenzie")
// and sends it here as JSON. This clerk writes straight into AtomicTable, in the same shape the app uses,
// so each phone and the fridge tablet pick it up on their next sync.
//
// Who may call it: only the Alexa skill whose id is in SKILL_ID. The Lambda permission (the AlexaSkill event in
// template.yaml) refuses every other skill, and the handler checks the id again. A skill that's still
// "in development" only answers on Echo devices registered to its developer's Amazon account.
//
// Whose data it changes: the household. OWNER_EMAIL is the owner's Atomic login. The clerk finds that
// person's user id (sub) in Cognito, then the owner's shared lists; whoever shares them is the second person.
//
//   to-dos  -> a task atom in that person's drawer (USER#<sub> | ATOM#<id>); "both" makes one for each, tied by pairId
//   events  -> a time-block atom (kind 'block', date, start, end), the same way
//   lists   -> an item on a shared list (LIST#<id> | ITEM#<id>), or on a personal checklist atom
//
// Writes use the same newest-wins condition as the other clerks, and bump syncedAt so a device's next pull sees them.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand, PutCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { CognitoIdentityProviderClient, ListUsersCommand } from '@aws-sdk/client-cognito-identity-provider';
import { randomUUID } from 'node:crypto';

const MAX_ITEM = 200;

// ---------- words ----------
const STOP = new Set(['the', 'a', 'an', 'my', 'our', 'list', 'lists', 'to', 'do', 'todo', 'to-do', 'please', 'some', 'item', 'event', 'task', 'with', 'at', 'for', 'on', 'in', 'of', 'and']);
export const norm = s => String(s ?? '').toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const words = s => norm(s).split(' ').filter(w => w && !STOP.has(w)).map(stem);
// "groceries" = "grocery", "eggs" = "egg": plurals match their singular
const stem = w => w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
// how well a spoken phrase matches a stored title: 1 = same words, 0 = nothing in common
export function score(spoken, title) {
  const a = words(spoken), b = words(title);
  if (!a.length || !b.length) return 0;
  if (a.join(' ') === b.join(' ')) return 1;
  const hits = a.filter(w => b.some(x => x === w || (w.length > 3 && (x.startsWith(w) || w.startsWith(x))))).length;
  if (!hits) return 0;
  // every spoken word is in the title ("dinner" -> "Dinner with mom"): a strong match, better the closer the lengths
  if (hits === a.length) return Math.min(0.99, 0.7 + 0.25 * hits / b.length + (norm(title).includes(norm(spoken)) ? 0.04 : 0));
  return 0.9 * hits / Math.max(a.length, b.length);
}
const best = (spoken, rows, title = r => r.title, min = 0.5) => {
  let top = null, s = 0;
  for (const r of rows) { const v = score(spoken, title(r)); if (v > s) { s = v; top = r; } }
  return s >= min ? top : null;
};
const sayList = arr => arr.length <= 1 ? (arr[0] || '') : arr.slice(0, -1).join(', ') + ' and ' + arr[arr.length - 1];
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_ITEM);
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- dates and times (the household's own time zone) ----------
const pad = n => String(n).padStart(2, '0');
const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const dayKeyIn = (tz, date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const addDays = (k, n) => { const d = new Date(k + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function sayDay(k, today) {
  if (k === today) return 'today';
  if (k === addDays(today, 1)) return 'tomorrow';
  const d = new Date(k + 'T12:00:00Z'), diff = Math.round((d - new Date(today + 'T12:00:00Z')) / 864e5);
  return diff > 0 && diff < 7 ? DAY[d.getUTCDay()] : `${DAY[d.getUTCDay()]}, ${MON[d.getUTCMonth()]} ${d.getUTCDate()}`;
}
export function sayTime(t) {
  let [h, m] = t.split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  return m ? `${h}:${pad(m)} ${ap}` : `${h} ${ap}`;
}
// AMAZON.DATE gives 2026-12-12, or a week (2026-W50), weekend (2026-W50-WE) or month (2026-12) for vaguer answers
export function parseDate(v, today) {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  if (v === 'PRESENT_REF') return today;
  const w = v.match(/^(\d{4})-W(\d{2})(-WE)?$/);
  if (w) { // ISO week -> its Monday (or Saturday for a weekend)
    const jan4 = new Date(Date.UTC(+w[1], 0, 4)), mon = new Date(jan4); mon.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + 7 * (+w[2] - 1));
    const k = addDays(mon.toISOString().slice(0, 10), w[3] ? 5 : 0);
    return k < today && !w[3] ? today : k;
  }
  return null;
}
// AMAZON.TIME gives 15:00, or MO / AF / EV / NI for "morning", "afternoon", "evening", "night"
const ROUGH = { MO: '09:00', AF: '14:00', EV: '18:00', NI: '20:00' };
export const parseTime = v => !v ? null : ROUGH[v] || (/^\d{2}:\d{2}$/.test(v) ? v : null);
const plusMinutes = (t, n) => { const m = Math.min(23 * 60 + 59, t.split(':').reduce((h, x) => h * 60 + +x) + n); return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
const minutes = t => t.split(':').reduce((h, x) => h * 60 + +x);

// ---------- Alexa replies ----------
const reply = (text, { ask = null, session = {} } = {}) => ({
  version: '1.0',
  sessionAttributes: session,
  response: {
    outputSpeech: { type: 'SSML', ssml: `<speak>${esc(text)}${ask ? ' ' + esc(ask) : ''}</speak>` },
    card: { type: 'Simple', title: 'Atomic', content: text },
    ...(ask ? { reprompt: { outputSpeech: { type: 'PlainText', text: ask } } } : {}),
    shouldEndSession: !ask,
  },
});
const HELP = 'You can say: add take out the trash for Kenzie tomorrow. Add milk to groceries. Remove eggs from groceries. '
  + "What's on the groceries list. Add dinner with Mom on Friday at 7 for both of us. Move dinner with Mom to 8. Cancel the dentist. "
  + 'Or: mark laundry as done.';

export function makeHandler({ ddb, table, skillId, tz = 'America/Los_Angeles', findOwner, now = () => new Date() }) {
  const q = async (pk, prefix) => {
    const out = []; let ExclusiveStartKey;
    do {
      const r = await ddb.send(new QueryCommand({ TableName: table, KeyConditionExpression: 'pk = :pk AND begins_with(sk, :p)', ExpressionAttributeValues: { ':pk': pk, ':p': prefix }, ExclusiveStartKey }));
      out.push(...(r.Items || [])); ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  };
  const putNewest = (pk, sk, extra, data) => ddb.send(new PutCommand({
    TableName: table, Item: { pk, sk, ...extra, updatedAt: data.updatedAt, syncedAt: data.updatedAt, data },
    ConditionExpression: 'attribute_not_exists(sk) OR updatedAt < :u', ExpressionAttributeValues: { ':u': data.updatedAt },
  }));
  const stamp = () => now().toISOString();
  // a change is always stamped later than the version it replaces, so newest-wins never turns it away
  const after = prev => { const t = stamp(); return prev && prev >= t ? new Date(Date.parse(prev) + 1).toISOString() : t; };
  const saveAtom = (sub, atom) => putNewest(`USER#${sub}`, `ATOM#${atom.id}`, { store: 'atoms' }, { ...atom, updatedAt: after(atom.updatedAt) });
  const saveLog = (sub, log) => putNewest(`USER#${sub}`, `LOG#${log.id}`, { store: 'logs' }, { ...log, updatedAt: after(log.updatedAt) });
  const saveShared = item => putNewest(`LIST#${item.listId}`, `ITEM#${item.id}`, {}, { ...item, updatedAt: after(item.updatedAt) });

  // ---------- the household: the owner plus whoever shares their lists ----------
  let homeCache = null;
  async function household() {
    if (homeCache && homeCache.at > Date.now() - 5 * 60_000) return homeCache.home;
    const owner = await findOwner();
    if (!owner) throw new Error('owner not found');
    const ptrs = await q(`USER#${owner}`, 'SHARED#');
    const lists = [], names = { [owner]: null }, boards = [];
    for (const p of ptrs) {
      const meta = (await ddb.send(new GetCommand({ TableName: table, Key: { pk: `LIST#${p.listId}`, sk: 'META' } }))).Item;
      if (!meta || meta.data.deletedAt || !meta.data.members.includes(owner)) continue;
      lists.push(meta.data);
      for (const m of meta.data.members) names[m] ||= meta.data.names?.[m] || null;
    }
    const others = Object.keys(names).filter(s => s !== owner);
    // the cleaning schedule names both people: its partner wins if the owner shares lists with more than one person
    for (const l of lists) {
      const rows = await q(`LIST#${l.id}`, 'ITEM#');
      const b = rows.map(r => r.data).find(d => d.kind === 'board' && !d.deletedAt);
      if (b) boards.push(...(b.board?.people || []));
    }
    const partner = others.length > 1 ? (boards.find(p => p.sub && p.sub !== owner)?.sub || others[0]) : others[0] || null;
    const people = [owner, partner].filter(Boolean).map(sub => {
      // a board person with no account yet (sub null) is the partner who hasn't opened the schedule
      const fromBoard = boards.find(p => p.sub === sub)?.name || (sub !== owner ? boards.find(p => !p.sub)?.name : null);
      return { sub, name: fromBoard || names[sub] || (sub === owner ? 'Owner' : 'Partner') };
    });
    homeCache = { at: Date.now(), home: { owner, people, lists } };
    return homeCache.home;
  }

  // who = "Kenzie" / "kenzie's" / "both" / "us" / "me" -> [person] (null: not said or unclear)
  function whoFrom(raw, home) {
    const w = norm(raw);
    if (!w) return null;
    if (/\b(both|us|everyone|everybody|all|two of us|together|we)\b/.test(w)) return home.people;
    if (/^(me|my|i|myself|mine)$/.test(w)) return null; // the Echo can't tell who's talking: ask by name
    const hit = home.people.find(p => norm(p.name) && (w.includes(norm(p.name)) || score(w, p.name) >= 0.8));
    return hit ? [hit] : null;
  }
  const whose = (ppl, home) => ppl.length === home.people.length && ppl.length > 1 ? 'both of you' : ppl.map(p => p.name).join(' and ');
  const possessive = (ppl, home) => ppl.length > 1 ? 'your' : `${ppl[0].name}'s`;
  const askWho = home => home.people.length > 1 ? `Who's it for: ${home.people.map(p => p.name).join(', ')}, or both?` : `Who's it for: ${home.people[0].name}?`;

  const newAtom = (fields, t) => ({
    id: `atom_${randomUUID()}`, sourceApp: 'atomic', createdAt: t, updatedAt: t, deletedAt: null,
    kind: 'task', title: '', elementId: null, isotopeId: null, moleculeId: null, repeat: null, target: { kind: 'check' },
    dueDate: null, date: null, start: null, end: null, items: [], completedOn: null, energy: null, focusOn: null,
    note: '', ongoing: false, pinned: false, order: Date.now(), addedBy: 'alexa', ...fields,
  });
  const liveAtoms = async sub => (await q(`USER#${sub}`, 'ATOM#')).map(r => r.data).filter(a => a && !a.deletedAt);

  // ---------- lists: shared lists first, then personal checklists ----------
  async function allLists(home) {
    const out = [];
    for (const l of home.lists) out.push({ type: 'shared', id: l.id, title: l.title });
    for (const p of home.people) for (const a of await liveAtoms(p.sub)) if (a.kind === 'list') out.push({ type: 'personal', sub: p.sub, atom: a, title: a.title, done: !!a.completedOn });
    return out;
  }
  async function findList(home, name) {
    const lists = await allLists(home);
    if (name) return { list: best(name, lists.filter(l => !l.done)) || best(name, lists), lists };
    // no list named: the shopping or grocery list, if there is one
    return { list: lists.find(l => /grocer|shopping/i.test(l.title)) || null, lists };
  }
  async function openItems(list) {
    if (list.type === 'shared') return (await q(`LIST#${list.id}`, 'ITEM#')).map(r => r.data).filter(i => !i.deletedAt && !i.done && !i.kind);
    return (list.atom.items || []).filter(i => !i.done);
  }
  const listName = l => /list$/i.test(l.title) ? `the ${l.title}` : `the ${l.title} list`;

  // ---------- the intents ----------
  const H = {
    async AddTaskIntent(s, home, today) {
      const task = clean(s.task);
      if (!task) return reply("Sorry, I didn't catch the to-do.", { ask: 'What should I add?' });
      const ppl = whoFrom(s.who, home);
      if (!ppl) return reply('', { ask: askWho(home), session: { pending: { intent: 'AddTaskIntent', slots: s } } });
      const due = parseDate(s.date, today);
      const t = stamp(), pairId = ppl.length > 1 ? `pair_${randomUUID()}` : undefined;
      for (const p of ppl) await saveAtom(p.sub, newAtom({ kind: 'task', title: cap(task), dueDate: due && due > today ? due : null, ...(pairId ? { pairId } : {}) }, t));
      return reply(`Added ${task} to ${possessive(ppl, home)} to-dos${due && due > today ? ' for ' + sayDay(due, today) : ''}.`);
    },

    async CompleteTaskIntent(s, home, today) {
      const ppl = whoFrom(s.who, home) || home.people;
      const open = [];
      for (const p of ppl) for (const a of await liveAtoms(p.sub)) if (a.kind === 'task' && !a.completedOn) open.push({ ...a, _sub: p.sub });
      const hit = best(s.task, open);
      if (!hit) return reply(`I couldn't find an open to-do called ${clean(s.task) || 'that'}.`);
      const group = hit.pairId ? open.filter(a => a.pairId === hit.pairId) : [hit];
      const t = stamp();
      for (const a of group) {
        const { _sub, ...atom } = a;
        await saveAtom(_sub, { ...atom, completedOn: today, doneStamp: t, doneDevice: 'alexa' });
        await saveLog(_sub, { id: `${atom.id}|${today}`, sourceApp: 'atomic', atomId: atom.id, date: today, status: 'done', count: 0, createdAt: t, deletedAt: null });
      }
      const who = group.map(a => home.people.find(p => p.sub === a._sub)?.name).filter(Boolean);
      return reply(`Done: ${hit.title}${home.people.length > 1 ? ', for ' + whose(home.people.filter(p => who.includes(p.name)), home) : ''}.`);
    },

    async AddToListIntent(s, home) {
      const item = clean(s.item);
      if (!item) return reply("Sorry, I didn't catch what to add.", { ask: 'What should I add?' });
      const { list, lists } = await findList(home, s.list);
      if (!list) {
        const names = lists.filter(l => !l.done).map(l => l.title);
        return reply(s.list ? `I couldn't find a list called ${s.list}.${names.length ? ' Your lists are ' + sayList(names) + '.' : ''}` : "Which list? Say, for example: add milk to groceries.");
      }
      const t = stamp();
      // several things at once: "milk, eggs and bread"
      const parts = item.split(/\s*(?:,| and )\s*/i).map(clean).filter(Boolean);
      if (list.type === 'shared') {
        const items = (await q(`LIST#${list.id}`, 'ITEM#')).map(r => r.data);
        let order = Math.max(0, ...items.map(i => i.order || 0));
        for (const text of parts) {
          await saveShared({ id: `si_${randomUUID()}`, listId: list.id, text: cap(text), done: false, doneBy: null, doneAt: null, order: ++order, createdBy: home.owner, createdAt: t, deletedAt: null });
        }
      } else {
        const add = parts.map(text => ({ id: `li_${randomUUID()}`, text: cap(text), done: false }));
        await saveAtom(list.sub, { ...list.atom, items: [...(list.atom.items || []), ...add], completedOn: null });
      }
      return reply(`Added ${sayList(parts)} to ${listName(list)}.`);
    },

    async RemoveFromListIntent(s, home, today, quiet = false) {
      const found = await findList(home, s.list), lists = found.lists;
      const named = s.list ? found.list : null; // no list said: look on every list
      if (s.list && !named) { const names = lists.filter(l => !l.done).map(l => l.title); return reply(`I couldn't find a list called ${s.list}.${names.length ? ' Your lists are ' + sayList(names) + '.' : ''}`); }
      const search = named ? [named] : lists.filter(l => !l.done);
      let hit = null, top = 0;
      for (const l of search) {
        const items = l.type === 'shared' ? (await q(`LIST#${l.id}`, 'ITEM#')).map(r => r.data).filter(i => !i.deletedAt && !i.kind) : (l.atom.items || []);
        for (const i of items) { const v = score(s.item, i.text) + (i.done ? 0 : 0.01); if (v > top) { top = v; hit = { l, i }; } }
      }
      if (!hit || top < 0.5) {
        if (quiet) return null;
        // "remove the dentist" can reach here too: try the calendar before giving up
        if (!named && (await H._findEvent({ event: s.item }, home, today))) return H.CancelEventIntent({ event: s.item }, home, today);
        return reply(`I couldn't find ${clean(s.item) || 'that'} on ${named ? listName(named) : 'your lists'}.`);
      }
      const { l, i } = hit;
      if (l.type === 'shared') await saveShared({ ...i, deletedAt: stamp() });
      else {
        const items = l.atom.items.filter(x => x.id !== i.id);
        const all = items.length > 0 && items.every(x => x.done);
        await saveAtom(l.sub, { ...l.atom, items, completedOn: all ? (l.atom.completedOn || dayKeyIn(tz, now())) : null });
      }
      return reply(`Removed ${i.text} from ${listName(l)}.`);
    },

    async ReadListIntent(s, home) {
      const { list, lists } = await findList(home, s.list);
      if (!list) {
        const names = lists.filter(l => !l.done).map(l => l.title);
        return reply((s.list ? `I couldn't find a list called ${s.list}. ` : '') + (names.length ? `Your lists are ${sayList(names)}.` : "You don't have any lists yet."));
      }
      const items = await openItems(list);
      if (!items.length) return reply(`${cap(listName(list))} is empty.`);
      const texts = items.map(i => i.text);
      return reply(`${cap(listName(list))} has ${items.length} thing${items.length === 1 ? '' : 's'}: ${sayList(texts.slice(0, 15))}${texts.length > 15 ? ', and more' : ''}.`);
    },

    async AddEventIntent(s, home, today) {
      const title = clean(s.event);
      if (!title) return reply("Sorry, I didn't catch the event.", { ask: 'What should I put on the calendar?' });
      const start = parseTime(s.time);
      if (!start) return reply('', { ask: `What time is ${title}?`, session: { pending: { intent: 'AddEventIntent', slots: s } } });
      const ppl = whoFrom(s.who, home);
      if (!ppl) return reply('', { ask: askWho(home), session: { pending: { intent: 'AddEventIntent', slots: s } } });
      const date = parseDate(s.date, today) || today;
      let end = parseTime(s.endTime);
      if (!end || minutes(end) <= minutes(start)) end = plusMinutes(start, 60);
      const t = stamp(), pairId = ppl.length > 1 ? `pair_${randomUUID()}` : undefined;
      for (const p of ppl) await saveAtom(p.sub, newAtom({ kind: 'block', title: cap(title), date, start, end, items: null, ...(pairId ? { pairId } : {}) }, t));
      return reply(`Added ${title} ${sayDay(date, today)} from ${sayTime(start)} to ${sayTime(end)}, for ${whose(ppl, home)}.`);
    },

    // events that match the spoken name, upcoming first; a "both" event comes back as all its copies
    async _findEvent(s, home, today) {
      const all = [];
      for (const p of home.people) for (const a of await liveAtoms(p.sub)) if (a.kind === 'block' && a.date && a.date >= today) all.push({ ...a, _sub: p.sub });
      const on = parseDate(s.onDate, today);
      const pool = on ? all.filter(a => a.date === on) : all;
      let hit = null, top = 0;
      for (const a of pool) { const v = score(s.event, a.title) - (Math.abs(new Date(a.date) - new Date(today)) / 864e5) * 0.001; if (v > top) { top = v; hit = a; } }
      if (!hit || top < 0.5) return null;
      return all.filter(a => a.id === hit.id || (hit.pairId && a.pairId === hit.pairId) || (!hit.pairId && a.title === hit.title && a.date === hit.date && a.start === hit.start));
    },

    async MoveEventIntent(s, home, today) {
      const group = await H._findEvent(s, home, today);
      if (!group) return reply(`I couldn't find an upcoming event called ${clean(s.event) || 'that'}.`);
      const ev = group[0];
      const date = parseDate(s.date, today), start = parseTime(s.time);
      if (!date && !start) return reply('', { ask: `When should ${ev.title} be?`, session: { pending: { intent: 'MoveEventIntent', slots: s } } });
      const len = minutes(ev.end) - minutes(ev.start);
      const newStart = start || ev.start, newEnd = plusMinutes(newStart, len > 0 ? len : 60), newDate = date || ev.date;
      for (const a of group) { const { _sub, ...atom } = a; await saveAtom(_sub, { ...atom, date: newDate, start: newStart, end: newEnd }); }
      return reply(`Moved ${ev.title} to ${sayDay(newDate, today)} at ${sayTime(newStart)}.`);
    },

    async RenameEventIntent(s, home, today) {
      const group = await H._findEvent(s, home, today);
      const name = clean(s.newName);
      if (!group) return reply(`I couldn't find an upcoming event called ${clean(s.event) || 'that'}.`);
      if (!name) return reply("Sorry, I didn't catch the new name.");
      for (const a of group) { const { _sub, ...atom } = a; await saveAtom(_sub, { ...atom, title: cap(name) }); }
      return reply(`Renamed ${group[0].title} to ${name}.`);
    },

    async CancelEventIntent(s, home, today) {
      const group = await H._findEvent(s, home, today);
      // "delete eggs" can reach here too: try the lists before giving up
      if (!group && !s.onDate) { const r = await H.RemoveFromListIntent({ item: s.event }, home, today, true); if (r) return r; }
      if (!group) return reply(`I couldn't find an upcoming event called ${clean(s.event) || 'that'}.`);
      const t = stamp();
      for (const a of group) { const { _sub, ...atom } = a; await saveAtom(_sub, { ...atom, deletedAt: t }); }
      return reply(`Removed ${group[0].title} on ${sayDay(group[0].date, today)} from the calendar.`);
    },
  };
  // the follow-up answer ("Kenzie", "at 3 PM", "Friday at noon") fills in what the last question asked for
  const FOLLOW = ['who', 'date', 'time', 'endTime'];

  return async function handler(event) {
    const req = event.request || {};
    const appId = event.context?.System?.application?.applicationId || event.session?.application?.applicationId;
    if (!skillId || appId !== skillId) throw new Error('Request from an unknown skill'); // never answer anyone else
    try {
      if (req.type === 'SessionEndedRequest') return { version: '1.0', response: {} };
      if (req.type === 'LaunchRequest') return reply('Atomic base here.', { ask: 'What should I add?' });
      if (req.type !== 'IntentRequest') return reply('Sorry, I can’t do that.');
      let name = req.intent?.name;
      const slots = Object.fromEntries(Object.entries(req.intent?.slots || {}).map(([k, v]) => [k, v?.value || null]).filter(([, v]) => v));
      if (name === 'AMAZON.HelpIntent') return reply(HELP, { ask: 'What would you like to do?' });
      if (['AMAZON.StopIntent', 'AMAZON.CancelIntent', 'AMAZON.NavigateHomeIntent'].includes(name)) return reply('Okay.');
      let s = slots;
      const pending = event.session?.attributes?.pending;
      if (name === 'FollowUpIntent') {
        if (!pending) return reply(HELP, { ask: 'What would you like to do?' });
        name = pending.intent;
        s = { ...pending.slots, ...Object.fromEntries(Object.entries(slots).filter(([k]) => FOLLOW.includes(k))) };
      }
      if (name === 'AMAZON.FallbackIntent') return reply("Sorry, I didn't get that.", { ask: 'Say help to hear what I can do, or tell me what to add.' });
      if (!H[name] || name.startsWith('_')) return reply("Sorry, I can't do that yet.");
      const home = await household();
      return await H[name](s, home, dayKeyIn(tz, now()));
    } catch (err) {
      console.error(err);
      return reply('Sorry, something went wrong reaching Atomic. Try again in a moment.');
    }
  };
}

// ---------- the real Lambda ----------
let real;
export const handler = event => {
  real ||= (() => {
    const cognito = new CognitoIdentityProviderClient({});
    const email = String(process.env.OWNER_EMAIL || '').toLowerCase().replace(/"/g, '');
    return makeHandler({
      ddb: DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } }),
      table: process.env.TABLE_NAME, skillId: process.env.SKILL_ID, tz: process.env.TIME_ZONE || 'America/Los_Angeles',
      async findOwner() {
        const r = await cognito.send(new ListUsersCommand({ UserPoolId: process.env.USER_POOL_ID, Filter: `email = "${email}"`, Limit: 2 }));
        return r.Users?.[0]?.Attributes?.find(a => a.Name === 'sub')?.Value || null;
      },
    });
  })();
  return real(event);
};
