// Atomic — cleaning schedule rules (v0.2.9). Pure logic, no screen and no storage, so it can be tested on its own.
//
// A cleaning schedule is a shared list holding three kinds of item:
//   board  { start, people: [{ name, mark, sub }] }  the settings: when rotation Week 1 starts, and the two people
//   chore  { sec, room, who, day, week }              one job. who = 0 or 1 (a person) or 'both'
//   check  { of, period, on, done, doneBy }           a job done for one day (daily) or one week (weekly kinds)
//
// Sections (sec):
//   daily   every day
//   days    one set weekday (day: 0 = Sunday … 6 = Saturday), e.g. vacuuming on Tuesday
//   weekly  once any day of the week
//   turns   once a week, and the two people swap every week: `who` does it in odd rotation weeks (1, 3), the other in even weeks (2, 4)
//   deep    once in one rotation week (week: 1-4), then the 4-week cycle starts over
import * as M from './model.js';

export const SECTIONS = [
  ['daily', 'DAILY'], ['days', 'ON SET DAYS'], ['weekly', 'WEEKLY'], ['turns', 'TAKING TURNS'], ['deep', 'DEEP CLEAN'],
];
export const WEEKLY_KINDS = new Set(['weekly', 'turns', 'deep']);
export const isWeekly = c => WEEKLY_KINDS.has(c.chore.sec);

// rotation week (1-4) for a day, or null before Week 1 starts
export function rotationWeek(board, k) {
  const start = board?.start;
  if (!start || k < M.weekStart(start)) return null;
  const weeks = Math.round((M.fromKey(M.weekStart(k)) - M.fromKey(M.weekStart(start))) / (7 * 864e5));
  return (weeks % 4) + 1;
}

// who does this chore on day k: 0, 1 or 'both' (null when it isn't on that day's schedule at all)
export function whoFor(c, board, k) {
  const ch = c.chore;
  if (ch.sec === 'turns') {
    const n = rotationWeek(board, k);
    if (!n) return null;
    if (ch.who === 'both') return 'both';
    return n % 2 === 1 ? ch.who : 1 - ch.who;
  }
  return ch.who;
}

// is the chore part of day k? (weekly kinds: part of every day of their week)
export function appliesOn(c, board, k) {
  const ch = c.chore;
  if (ch.sec === 'daily' || ch.sec === 'weekly') return true;
  if (ch.sec === 'days') return M.weekday(k) === ch.day;
  if (ch.sec === 'turns') return rotationWeek(board, k) !== null;
  if (ch.sec === 'deep') return rotationWeek(board, k) === ch.week;
  return false;
}

// a daily job is checked off per day, the weekly kinds once per week (keyed by that week's Monday)
export const periodFor = (c, k) => (isWeekly(c) ? M.weekStart(k) : k);
export const checkId = (choreId, period) => `ck_${choreId}_${period}`;

export const mine = (who, meIndex) => who === 'both' || (meIndex !== null && who === meIndex);

// the letter shown in the week grid for 0 / 1 / 'both'
export function markOf(board, who) {
  const p = board?.people || [];
  if (who === 'both') return (p[0]?.mark || 'A') + (p[1]?.mark || 'B');
  return p[who]?.mark || (who === 0 ? 'A' : 'B');
}
export function nameOf(board, who) {
  const p = board?.people || [];
  if (who === 'both') return 'both of you';
  return p[who]?.name || (who === 0 ? 'Person 1' : 'Person 2');
}
// a mark for a name: its first letter, or (when both names start the same) the first letter of yours that isn't in theirs
export function suggestMarks(a, b) {
  const A = String(a || 'A').trim().toUpperCase(), B = String(b || 'B').trim().toUpperCase();
  const m1 = A[0] || 'A';
  let m2 = B[0] || 'B';
  const rest = [...B.slice(1)].reverse();
  if (m2 === m1) m2 = rest.find(ch => /[B-DF-HJ-NP-TV-Z]/.test(ch) && !A.includes(ch)) || rest.find(ch => /[A-Z]/.test(ch) && !A.includes(ch)) || rest.find(ch => /[A-Z]/.test(ch) && ch !== m1) || '2';
  return [m1, m2];
}

// which person on the board is "me" (by account), with a fallback for a list that has two members and one unclaimed slot
export function meIndex(board, mySub, members = []) {
  const p = board?.people || [];
  const i = p.findIndex(x => x.sub && x.sub === mySub);
  if (i >= 0) return i;
  const claimed = p.findIndex(x => x.sub);
  if (claimed >= 0 && members.some(m => m.sub === mySub)) return 1 - claimed; // the person who set it up claimed the other slot
  return null;
}

// every chore of a week, grouped by section and in order; turns and deep only once rotation has started
export function weekRows(chores, board, monday) {
  const n = rotationWeek(board, monday);
  const out = [];
  for (const [sec, label] of SECTIONS) {
    let list = chores.filter(c => c.chore.sec === sec);
    if (sec === 'turns' && !n) list = [];
    if (sec === 'deep') list = n ? list.filter(c => c.chore.week === n) : [];
    if (sec === 'days') list.sort((a, b) => ((a.chore.day + 6) % 7) - ((b.chore.day + 6) % 7) || (a.order ?? 0) - (b.order ?? 0));
    if (list.length) out.push({ sec, label: sec === 'deep' ? `DEEP CLEAN · WEEK ${n}` : label, chores: list });
  }
  return out;
}

// ---------- the starter schedule (person 0 = whoever sets it up, person 1 = the other) ----------
const D = (text, who, room) => ({ text, sec: 'daily', who, room });
const W = (text, who, room) => ({ text, sec: 'weekly', who, room });
export const STARTER = [
  D('Wipe kitchen counters and stovetop after dinner', 1, 'Kitchen'),
  D('Quick wipe of both bathroom sinks and counters', 1, 'Bathrooms'),
  D('Load and run the dishwasher after dinner', 1, 'Kitchen'),
  D('Wash pots and pans left in the sink', 1, 'Kitchen'),
  D('Unload clean dishes from the dishwasher', 0, 'Kitchen'),
  D('10-minute living room reset (pillows, blankets, clutter)', 0, 'Living room'),
  D('Run the robot vacuum', 0, 'Whole apartment'),
  D('Vacuum the bed and make the bed', 0, 'Bedroom'),
  D('Take out the trash when full', 'both', 'Kitchen'),
  D('Put away your own clothes, shoes and bags', 'both', 'Everywhere'),
  D('Squeegee the shower after you use it', 'both', 'Bathrooms'),
  D('Clear your side of the home office desk', 'both', 'Office'),
  { text: 'Vacuum every room, rugs and under couch cushions', sec: 'days', day: 2, who: 0, room: 'Whole apartment' },
  { text: 'Vacuum every room, rugs and under couch cushions', sec: 'days', day: 6, who: 1, room: 'Whole apartment' },
  W('Clean bathroom 1 top to bottom: toilet, shower, sink, mirror, floor', 1, 'Bathroom 1'),
  W('Dust all surfaces, shelves, TV stand and nightstands', 1, 'Whole apartment'),
  W('Wipe appliance fronts, inside the microwave and cabinet handles', 1, 'Kitchen'),
  W('Wash, dry and fold towels and bedding', 1, 'Laundry'),
  W('Clean bathroom 2 top to bottom: toilet, shower, sink, mirror, floor', 0, 'Bathroom 2'),
  W('Empty every trash can and wipe the kitchen bin lid', 0, 'Whole apartment'),
  W('Scrub the kitchen sink and freshen the drain or disposal', 0, 'Kitchen'),
  W('Change sheets and pillowcases on both beds', 'both', 'Bedrooms'),
  W('Swap in fresh bath towels, hand towels and dish towels', 'both', 'Bathrooms and kitchen'),
  { text: 'Mop all hard floors (after vacuuming)', sec: 'turns', who: 1, room: 'Whole apartment' },
  { text: 'Clean the fridge: toss old leftovers, wipe shelves and spills', sec: 'turns', who: 0, room: 'Kitchen' },
  ...[
    [1, 'Wipe down baseboards in the living areas', 1], [1, 'Clean the inside of the oven', 1],
    [1, 'Disinfect light switches, door handles and remotes', 0], [1, 'Deep clean fridge shelves and drawers', 0],
    [2, 'Wash shower curtain liners and bath mats', 1], [2, 'Descale showerheads and faucets with vinegar', 1],
    [2, 'Scrub grout in both bathrooms', 0], [2, 'Clean the dishwasher filter and run a cleaning cycle', 0],
    [3, 'Wash pillows, duvets and mattress pads', 1], [3, 'Declutter one closet or dresser', 1],
    [3, 'Clean windows, sills and sliding door tracks', 0], [3, 'Dust blinds and wipe window coverings', 0], [3, 'Move furniture and vacuum underneath', 0],
    [4, 'Wipe kitchen cabinet fronts', 1], [4, 'Clear and wipe under both bathroom sinks', 1],
    [4, 'Clean the washer gasket', 0], [4, 'Dust and wipe office electronics, monitors and keyboards', 0],
  ].map(([week, text, who]) => ({ text, sec: 'deep', week, who, room: '' })),
];

// next Monday on or after day k (where Week 1 starts by default)
export const nextMonday = k => (M.weekday(k) === 1 ? k : M.addDays(M.weekStart(k), 7));
