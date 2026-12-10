// HOUSEHOLD (v0.3.0) — what the fridge board shows of each person's own items: events (time blocks),
// to-dos and habits for a day, and their checklists. Pure logic (no DOM, no storage), so it can be tested in Node.
//
// A "source" is one person's items as the board sees them:
//   { idx: 0 | 1, name, mine: true | false, atoms: [atom], logsFor: atomId -> Map(date -> log) }
// mine = the account the tablet is signed in to (those items can be checked off here);
// the other person's come read-only from the household read (GET /shared/household), if they allowed it.
import * as M from './model.js';

// logs from the household read -> the same lookup the app uses for its own logs
export function logIndex(logs) {
  const byAtom = new Map();
  for (const l of logs || []) {
    if (l.deletedAt) continue;
    if (!byAtom.has(l.atomId)) byAtom.set(l.atomId, new Map());
    byAtom.get(l.atomId).set(l.date, l);
  }
  return id => byAtom.get(id) || new Map();
}

// "15:00" -> "3p", "15:30" -> "3:30p"
export function shortTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''}${h < 12 ? 'a' : 'p'}`;
}

// one person's day k: events (by start time), to-dos and habits
//   calendar: true = only what belongs to that date (to-dos due that day), for the month cells;
//   false = what Today would show (on the real today that includes overdue and undated open to-dos)
export function dayOf(src, k, today = M.todayKey(), { calendar = false } = {}) {
  const events = [], tasks = [], habits = [];
  for (const a of src.atoms) {
    if (a.deletedAt) continue;
    const logs = src.logsFor(a.id);
    if (a.kind === 'block') {
      if (M.isScheduled(a, k)) events.push({ a, who: src.idx, mine: src.mine });
    } else if (a.kind === 'task') {
      const on = calendar ? (a.dueDate === k || a.completedOn === k) : M.showsOn(a, logs, k, today);
      if (on) tasks.push({ a, who: src.idx, mine: src.mine, done: !!a.completedOn });
    } else if (a.kind === 'habit') {
      if (M.showsOn(a, logs, k, today) && M.countsToday(a, logs, k)) habits.push({ a, who: src.idx, mine: src.mine, done: M.statusFor(a, logs, k) === 'done' });
    }
  }
  events.sort((x, y) => String(x.a.start).localeCompare(String(y.a.start)));
  tasks.sort((x, y) => Number(x.done) - Number(y.done) || (x.a.order ?? 0) - (y.a.order ?? 0));
  habits.sort((x, y) => Number(x.done) - Number(y.done) || (x.a.order ?? 0) - (y.a.order ?? 0));
  return { events, tasks, habits };
}

// several people's rows together; an item made "for both of us" (the same pairId in each account)
// shows once, marked 'both', done only when every copy is done
export function mergeRows(rows) {
  const out = [], byPair = new Map();
  for (const r of rows) {
    const pid = r.a.pairId;
    if (!pid) { out.push(r); continue; }
    const seen = byPair.get(pid);
    if (!seen) { const copy = { ...r, copies: [r] }; byPair.set(pid, copy); out.push(copy); continue; }
    seen.copies.push(r);
    if (seen.who !== r.who) seen.who = 'both';
    seen.done = seen.done && r.done;
    if (r.mine && !seen.mine) { seen.a = r.a; seen.mine = true; } // check off from the board's own copy
  }
  return out;
}

export function householdDay(sources, k, today = M.todayKey(), opts = {}) {
  const days = sources.map(s => dayOf(s, k, today, opts));
  const pick = key => mergeRows(days.flatMap(d => d[key]));
  const events = pick('events').sort((x, y) => String(x.a.start).localeCompare(String(y.a.start)));
  return { events, tasks: pick('tasks'), habits: pick('habits') };
}

// each person's open checklists (personal 'list' items), newest-first order kept by `order`
export function listsOf(src) {
  return src.atoms.filter(a => a.kind === 'list' && !a.deletedAt && !a.completedOn)
    .sort((x, y) => (x.order ?? 0) - (y.order ?? 0)).map(a => ({ a, who: src.idx, mine: src.mine }));
}
