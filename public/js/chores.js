// Atomic — the cleaning schedule's data actions (v0.2.9).
// A schedule is a shared list (see shared.js) whose items are a board, chores and check-offs (rules in choreplan.js).
// Every change is saved on this device first and sent to the shared-list clerk later, like any shared item.
import { S, save } from './state.js';
import * as M from './model.js';
import * as P from './choreplan.js';
import * as Shared from './shared.js';

const liveItems = listId => S.sitems.filter(i => i.listId === listId && !i.deletedAt);

// the board item of a list (null if the list isn't a cleaning schedule)
export const boardItem = listId => liveItems(listId).find(i => i.kind === 'board') || null;
export const isBoardList = listId => !!boardItem(listId);
// the cleaning schedule you're on (the first one, if somehow there are two)
export function current() {
  const l = S.slists.filter(x => !x.deletedAt).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).find(x => isBoardList(x.id));
  if (!l) return null;
  const b = boardItem(l.id);
  const chores = liveItems(l.id).filter(i => i.kind === 'chore').sort((x, y) => (x.order ?? 0) - (y.order ?? 0));
  return { list: l, boardRec: b, board: b.board, chores, me: P.meIndex(b.board, Shared.me(), l.members || []) };
}

export function checkOf(choreId, period) {
  const it = S.sitems.find(i => i.id === P.checkId(choreId, period));
  return it && !it.deletedAt && it.done ? it : null;
}
// who checked it, in plain words
export function checkedBy(cur, check) {
  if (!check) return '';
  if (check.doneBy === Shared.me()) return 'you';
  const m = (cur.list.members || []).find(x => x.sub === check.doneBy);
  if (m) return m.name;
  const p = cur.board.people.find(x => x.sub === check.doneBy);
  return p?.name || P.nameOf(cur.board, cur.me === null ? 1 : 1 - cur.me);
}

// ---------- set up: a new shared list called "Cleaning" with the starter schedule ----------
export async function setup({ myName, myMark, otherName, otherMark, start, title = 'Cleaning' }) {
  const list = await Shared.createList(title);
  const now = M.nowIso();
  const base = { listId: list.id, done: false, doneBy: null, doneAt: null, createdBy: Shared.me(), sourceApp: M.SOURCE_APP, createdAt: now, updatedAt: now, deletedAt: null };
  await save('sitems', { ...base, id: M.uid('cb'), text: 'Cleaning schedule', order: 0, kind: 'board',
    board: { start, people: [{ name: myName, mark: myMark, sub: Shared.me() }, { name: otherName, mark: otherMark, sub: null }] } });
  let order = 0;
  for (const c of P.STARTER) {
    await save('sitems', { ...base, id: M.uid('si'), text: c.text, order: ++order, kind: 'chore',
      chore: { sec: c.sec, room: c.room || '', who: c.who, day: c.day ?? null, week: c.week ?? null } });
  }
  return list;
}

// ---------- check off: one record per chore per day (or per week), so both phones write the same record ----------
// by: who gets credit (a member's id). Phones leave it out (credit goes to you); the fridge board passes the person whose chore it is.
export async function toggle(choreId, k, by = null) {
  const cur = current(); if (!cur) return null;
  const c = cur.chores.find(x => x.id === choreId); if (!c) return null;
  const period = P.periodFor(c, k);
  const id = P.checkId(choreId, period);
  const prev = S.sitems.find(i => i.id === id);
  const done = !(prev && !prev.deletedAt && prev.done);
  const t = M.nowIso();
  const who = by && (cur.list.members || []).some(m => m.sub === by) ? by : Shared.me();
  const rec = prev
    ? { ...prev, deletedAt: null, done, on: k, doneBy: done ? who : null, doneAt: done ? t : null }
    : { id, listId: cur.list.id, sourceApp: M.SOURCE_APP, createdAt: t, updatedAt: t, deletedAt: null, text: '', order: 0, createdBy: Shared.me(),
      kind: 'check', of: choreId, period, on: k, done, doneBy: who, doneAt: t };
  await save('sitems', rec);
  return { done, chore: c };
}

// ---------- change the schedule ----------
export async function editChore(choreId, patch) {
  const it = S.sitems.find(i => i.id === choreId); if (!it) return false;
  const text = patch.text !== undefined ? String(patch.text).trim().slice(0, 200) : it.text;
  if (!text) return false;
  await save('sitems', { ...it, text, chore: { ...it.chore, ...(patch.chore || {}) } });
  return true;
}
export async function addChore(fields) {
  const cur = current(); if (!cur) return null;
  const text = String(fields.text || '').trim().slice(0, 200); if (!text) return null;
  const order = cur.chores.reduce((m, c) => Math.max(m, c.order ?? 0), 0) + 1;
  return save('sitems', M.newRecord('si', { listId: cur.list.id, text, order, kind: 'chore', done: false, doneBy: null, doneAt: null, createdBy: Shared.me(),
    chore: { sec: fields.sec, room: fields.room || '', who: fields.who, day: fields.day ?? null, week: fields.week ?? null } }));
}
export const removeChore = choreId => { const it = S.sitems.find(i => i.id === choreId); return it && save('sitems', { ...it, deletedAt: M.nowIso() }); };

export async function editBoard(patch) {
  const cur = current(); if (!cur) return false;
  await save('sitems', { ...cur.boardRec, board: { ...cur.board, ...patch } });
  return true;
}
// the second person claims their slot the first time they open the schedule (so "mine" works on their phone)
export async function claimSlot() {
  const cur = current();
  if (!cur || cur.me === null || cur.board.people[cur.me]?.sub === Shared.me()) return false;
  const people = cur.board.people.map((p, i) => (i === cur.me ? { ...p, sub: Shared.me() } : p));
  await save('sitems', { ...cur.boardRec, board: { ...cur.board, people } });
  return true;
}

// ---------- what Today shows: your chores for day k (and how the other person is doing) ----------
export function forDay(cur, k) {
  const rows = [];
  for (const c of cur.chores) {
    if (!P.appliesOn(c, cur.board, k)) continue;
    const who = P.whoFor(c, cur.board, k);
    if (who === null) continue;
    const check = checkOf(c.id, P.periodFor(c, k));
    // a weekly chore done earlier in the week stays off later days; it shows on the day it was done
    if (P.isWeekly(c) && check && check.on !== k) continue;
    rows.push({ c, who, check });
  }
  return rows;
}
