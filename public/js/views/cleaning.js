// CLEANING (v0.2.9) — the cleaning schedule two people share: a week grid (days across, chores down, each cell
// marked with whose job it is), a CLEANING section on Today, and the sheets to set it up and change chores.
import { S } from '../state.js';
import * as A from '../state.js';
import * as M from '../model.js';
import * as P from '../choreplan.js';
import * as C from '../chores.js';
import * as Shared from '../shared.js';
import * as Auth from '../auth.js';
import { cloudReady } from '../config.js';
import { esc, openSheet, closeSheet, toast } from '../ui.js';
import { openSharedMenu } from './shared.js';
import { openAccount } from './account.js';

const DAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const weekOf = () => S.ui.cleanWeek || M.weekStart(M.todayKey());
const days = monday => Array.from({ length: 7 }, (_, i) => M.addDays(monday, i));
const range = monday => {
  const end = M.addDays(monday, 6);
  return M.shortDate(monday).toUpperCase() + ' – ' + (end.slice(5, 7) === monday.slice(5, 7) ? String(M.fromKey(end).getDate()) : M.shortDate(end).toUpperCase());
};
let claiming = false;

// ---------- the screen ----------
export function render() {
  if (!cloudReady() || !Auth.signedIn()) {
    return `${head('')}<p class="dim">the cleaning schedule is shared between two accounts, so it needs you signed in.</p>
      <div class="actions" style="justify-content:flex-start"><button class="btn solid vt" data-action="signin">SIGN IN</button></div>`;
  }
  const cur = C.current();
  if (!cur) return setupIntro();
  if (cur.me !== null && cur.board.people[cur.me]?.sub !== Shared.me() && !claiming) { // the other person's first visit
    claiming = true; queueMicrotask(async () => { await C.claimSlot(); claiming = false; });
  }
  const monday = weekOf();
  const real = M.todayKey();
  const n = P.rotationWeek(cur.board, monday);
  const filter = S.ui.cleanWho ?? 'all';
  const people = cur.board.people;
  const partnerIn = (cur.list.members || []).length > 1;

  const groups = P.weekRows(cur.chores, cur.board, monday).map(g => {
    const rows = g.chores.map(c => choreRow(cur, c, monday, real, filter)).filter(Boolean).join('');
    return rows ? `<div class="cg-sec vt">${esc(g.label)}${g.sec === 'turns' ? ' <small>swaps every week</small>' : ''}</div>${rows}` : '';
  }).join('');

  const stats = weekStats(cur, monday, real);
  const bar = (label, s) => `<div class="cstat"><span class="vt">${esc(label)}</span><div class="bar"><i style="width:${s.total ? Math.round((s.done / s.total) * 100) : 0}%"></i></div><span class="n">${s.done} of ${s.total}</span></div>`;

  return `${head(n ? `WEEK ${n} OF 4` : 'BEFORE WEEK 1', cur)}
    <div class="daynav cweek">
      <button class="btn vt" data-action="cweekprev" aria-label="Previous week">◀</button>
      <div class="dlabel"><span class="vt glow">${range(monday)}</span><small>${monday === M.weekStart(real) ? 'this week' : monday < M.weekStart(real) ? 'past week' : 'coming week'}${n ? '' : ` · rotation starts ${esc(M.prettyDate(cur.board.start))}`}</small></div>
      <button class="btn vt" data-action="cweeknext" aria-label="Next week">▶</button>
    </div>
    ${monday !== M.weekStart(real) ? `<button class="btn vt backtoday" data-action="cweekthis">◀ BACK TO THIS WEEK</button>` : ''}
    <div class="cstats">${bar(people[0]?.name || 'Person 1', stats[0])}${bar(people[1]?.name || 'Person 2', stats[1])}${bar('Together', stats.both)}</div>
    <div class="chips" role="toolbar" aria-label="Show chores for">
      <button class="chip ${filter === 'all' ? 'on' : ''}" data-action="cwho" data-who="all">Everyone</button>
      ${people.map((p, i) => `<button class="chip ${filter === i ? 'on' : ''}" data-action="cwho" data-who="${i}">${esc(p.name)}${cur.me === i ? ' (you)' : ''}</button>`).join('')}
    </div>
    <div class="cgrid" role="table" aria-label="Cleaning schedule, ${esc(range(monday))}">
      <div class="cg-row cg-head" role="row"><span role="columnheader" class="cg-name dim">CHORE</span>${days(monday).map(k => `<span role="columnheader" class="cg-day ${k === real ? 'today' : ''}" aria-label="${M.DAY_FULL[M.weekday(k)]}">${DAY_LETTER[M.weekday(k)]}<small>${M.fromKey(k).getDate()}</small></span>`).join('')}</div>
      ${groups || `<p class="empty">&gt; nothing for ${filter === 'all' ? 'anyone' : esc(P.nameOf(cur.board, filter))} this week.</p>`}
    </div>
    <div class="legend cleg">${people.map((p, i) => `<span><b class="vt">${esc(p.mark)}</b> = ${esc(p.name)}</span>`).join('')}<span><b class="vt">${esc(P.markOf(cur.board, 'both'))}</b> = either of you</span><span><b class="vt">✓</b> = done</span></div>
    <p class="dim" style="font-size:13px">tap a box to check it off · tap a chore's name to change it${partnerIn ? '' : ` · ${esc(people[1]?.name || 'the other person')} isn't on it yet: tap ⋯ to invite them`}</p>
    <div class="actions" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn vt" data-action="cadd">+ ADD A CHORE</button></div>`;
}

function head(sub, cur) {
  return `<div class="chead"><h2 class="vt glow">// CLEANING</h2><span class="vt dim">${esc(sub)}</span>
    ${cur ? `<button class="more" data-action="cmenu" aria-label="Cleaning schedule options">⋯</button>` : ''}</div>`;
}

function choreRow(cur, c, monday, real, filter) {
  const ds = days(monday);
  const name = `<button class="cg-name" data-action="cedit" data-id="${c.id}">${esc(c.text)}${c.chore.room ? `<small>${esc(c.chore.room)}</small>` : ''}</button>`;
  if (P.isWeekly(c)) {
    const who = P.whoFor(c, cur.board, monday);
    if (filter !== 'all' && who !== filter && who !== 'both') return '';
    const check = C.checkOf(c.id, monday);
    const future = monday > real;
    const day = monday === M.weekStart(real) ? real : M.addDays(monday, 6); // a past week is checked off on its Sunday
    const doneDay = check ? M.DAY_FULL[M.weekday(check.on)] : '';
    const label = check ? `done ${doneDay} by ${C.checkedBy(cur, check)}` : future ? 'that week' : 'this week';
    return `<div class="cg-row wk ${check ? 'done' : ''}" role="row">${name}
      <button class="cg-week ${check ? 'done' : ''}" data-action="ccheck" data-id="${c.id}" data-date="${day}" ${future ? 'disabled' : ''} aria-pressed="${!!check}"
        aria-label="${esc(c.text)}: ${esc(P.nameOf(cur.board, who))}, ${esc(label)}"><span class="vt mk">[${check ? '✓' : '&nbsp;'}] ${esc(P.markOf(cur.board, who))}</span> <span class="wl">${esc(label)}</span></button></div>`;
  }
  const who = c.chore.who;
  if (filter !== 'all' && who !== filter && who !== 'both') return '';
  const cells = ds.map(k => {
    if (!P.appliesOn(c, cur.board, k)) return `<span class="cg-cell off" aria-hidden="true">·</span>`;
    const check = C.checkOf(c.id, k);
    const st = check ? 'done' : k > real ? 'later' : k === real ? 'due' : 'miss';
    const say = `${esc(c.text)}, ${M.DAY_FULL[M.weekday(k)]}: ${esc(P.nameOf(cur.board, who))}${check ? `, done by ${esc(C.checkedBy(cur, check))}` : ''}`;
    return `<button class="cg-cell ${st} ${k === real ? 'today' : ''} ${who === 'both' ? 'two' : ''}" data-action="ccheck" data-id="${c.id}" data-date="${k}" ${k > real ? 'disabled' : ''} aria-pressed="${!!check}" aria-label="${say}">${check ? '✓' : esc(P.markOf(cur.board, who))}</button>`;
  }).join('');
  return `<div class="cg-row" role="row">${name}${cells}</div>`;
}

// how many of this week's jobs each person (and "both") has done
function weekStats(cur, monday, real) {
  const out = { 0: { done: 0, total: 0 }, 1: { done: 0, total: 0 }, both: { done: 0, total: 0 } };
  for (const g of P.weekRows(cur.chores, cur.board, monday)) {
    for (const c of g.chores) {
      if (P.isWeekly(c)) {
        const s = out[P.whoFor(c, cur.board, monday)]; s.total++; if (C.checkOf(c.id, monday)) s.done++;
      } else {
        for (const k of days(monday)) if (P.appliesOn(c, cur.board, k)) { const s = out[c.chore.who]; s.total++; if (C.checkOf(c.id, k)) s.done++; }
      }
    }
  }
  return out;
}

function setupIntro() {
  const ready = Shared.canChores();
  return `${head('')}
    <p>one schedule for the two of you: who does what each day and week, with the weekly swaps and the 4-week deep clean worked out for you. you each check off your own chores on your own phone.</p>
    ${ready ? '' : `<p class="overdue" style="font-size:13px">the back office needs the v0.2.9 update first (run <span class="vt">sam build &amp;&amp; sam deploy</span> in backend/). then tap SYNC NOW in SETTINGS.</p>`}
    <div class="actions" style="justify-content:flex-start;flex-wrap:wrap">
      <button class="btn solid vt" data-action="csetup" ${ready ? '' : 'disabled'}>SET UP THE SCHEDULE</button>
      <button class="btn vt" data-action="joinshared">JOIN WITH A CODE</button>
    </div>
    <p class="dim" style="font-size:13px">if the other person already set it up, ask them for a code (⋯ → invite on their schedule).</p>`;
}

// ---------- Today: your chores for the day, and how the other person is doing ----------
export function todaySection(k) {
  const cur = C.current();
  if (!cur) return null;
  const real = M.todayKey();
  const rows = C.forDay(cur, k);
  const me = cur.me;
  const mineRows = rows.filter(r => P.mine(r.who, me));
  const theirs = rows.filter(r => !P.mine(r.who, me));
  const done = mineRows.filter(r => r.check).length;
  const other = me === null ? null : 1 - me;
  const theirDone = theirs.filter(r => r.check).length;
  const n = P.rotationWeek(cur.board, k);
  const items = mineRows.map(({ c, who, check }) => {
    const tag = P.isWeekly(c) ? (c.chore.sec === 'turns' ? 'your turn this week' : c.chore.sec === 'deep' ? `deep clean · week ${n}` : 'this week') : '';
    return `<li class="hb ${check ? 'done' : ''}"><div class="irow">
      <button class="chk small vt" data-action="ccheck" data-id="${c.id}" data-date="${k}" ${k > real ? 'disabled' : ''} aria-pressed="${!!check}" aria-label="${check ? 'Uncheck' : 'Check'} ${esc(c.text)}">[<span class="mark">${check ? '✓' : '&nbsp;'}</span>]</button>
      <span class="itxt">${esc(c.text)}${tag || c.chore.room ? `<small class="cmeta">${[c.chore.room, tag].filter(Boolean).map(esc).join(' · ')}</small>` : ''}</span>
      ${check ? `<span class="by">${esc(C.checkedBy(cur, check))}</span>` : who === 'both' ? `<span class="by">${esc(P.markOf(cur.board, 'both'))}</span>` : ''}</div></li>`;
  }).join('');
  const html = `<div class="listcard cleancard">
    <ul class="items">${items || `<li class="dim" style="padding:6px 0">nothing for you ${k === real ? 'today' : 'this day'}.</li>`}</ul>
    ${other !== null && theirs.length ? `<p class="dim cother">${esc(P.nameOf(cur.board, other))}: ${theirDone} of ${theirs.length} done${k === real ? ' today' : ''}</p>` : ''}
    <button class="btn vt moveleft" data-action="gocleaning" data-date="${k}">OPEN THE WEEK ▶</button>
  </div>`;
  return { html, count: `${done} of ${mineRows.length}` };
}

// ---------- sheets ----------
const radio = (name, value, label, on) => `<label><input type="radio" name="${name}" value="${value}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
function mondayOptions(selected) {
  const base = M.weekStart(M.todayKey());
  const opts = Array.from({ length: 12 }, (_, i) => M.addDays(base, (i - 4) * 7));
  if (selected && !opts.includes(selected)) opts.push(selected);
  return opts.sort().map(k => `<option value="${k}" ${k === selected ? 'selected' : ''}>Monday, ${M.MONTHS[M.fromKey(k).getMonth()]} ${M.fromKey(k).getDate()}</option>`).join('');
}

export function openSetup() {
  if (!Shared.canChores()) return toast('the back office needs the v0.2.9 update first');
  const mine = Shared.myName();
  const [m1] = P.suggestMarks(mine, '');
  openSheet(`<h2>SET UP CLEANING</h2>
    <p class="dim" style="font-size:13px">it starts filled in with a full schedule for two: daily, set-day vacuuming, weekly, weekly swaps and a 4-week deep clean. your chores are the first person's. change any chore later by tapping its name.</p>
    <form class="form" id="cset" autocomplete="off">
      <label for="c-me">YOUR NAME</label><input class="field" id="c-me" name="me" maxlength="30" required value="${esc(mine)}">
      <label for="c-mem">YOUR LETTER IN THE GRID</label><input class="field vt" id="c-mem" name="mem" maxlength="1" required value="${esc(m1)}" style="max-width:80px;font-size:22px">
      <label for="c-ot">THE OTHER PERSON'S NAME</label><input class="field" id="c-ot" name="ot" maxlength="30" required placeholder="their name">
      <label for="c-otm">THEIR LETTER</label><input class="field vt" id="c-otm" name="otm" maxlength="1" required value="" style="max-width:80px;font-size:22px">
      <label for="c-start">ROTATION WEEK 1 STARTS</label><select class="field" id="c-start" name="start">${mondayOptions(P.nextMonday(M.todayKey()))}</select>
      <p class="overdue" id="c-err" role="alert" style="font-size:13px;min-height:1em;margin:8px 0 0"></p>
      <div class="actions"><button type="button" class="btn vt" data-x="cancel">CANCEL</button><button type="submit" class="btn solid vt">CREATE</button></div>
    </form>`, root => {
    const f = root.querySelector('#cset');
    root.querySelector('[data-x=cancel]').onclick = closeSheet;
    // suggest their letter from their name, unless it was typed by hand
    let typed = false;
    f.otm.addEventListener('input', () => { typed = true; });
    const suggest = () => { if (typed) return; const m = P.suggestMarks(f.me.value, f.ot.value)[1]; f.otm.value = f.ot.value.trim() && m !== f.mem.value.toUpperCase() ? m : ''; };
    f.ot.addEventListener('input', suggest);
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const me = f.me.value.trim(), ot = f.ot.value.trim(), mem = f.mem.value.trim().toUpperCase(), otm = f.otm.value.trim().toUpperCase();
      if (mem === otm) { root.querySelector('#c-err').textContent = 'pick two different letters'; return; }
      closeSheet();
      await C.setup({ myName: me, myMark: mem, otherName: ot, otherMark: otm, start: f.start.value });
      S.ui.cleanWeek = M.weekStart(M.todayKey());
      toast(`cleaning schedule made · tap ⋯ to invite ${ot}`);
    });
  });
}

export function openChore(id = null) {
  const cur = C.current(); if (!cur) return;
  const c = id ? cur.chores.find(x => x.id === id) : null;
  const ch = c?.chore || { sec: 'weekly', who: cur.me ?? 0, room: '', day: 1, week: 1 };
  const people = cur.board.people;
  const whoKey = String(ch.who);
  openSheet(`<h2>${c ? 'CHANGE CHORE' : 'NEW CHORE'}</h2>
    <form class="form" id="cch" autocomplete="off">
      <label for="cc-t">CHORE</label><input class="field" id="cc-t" name="t" maxlength="200" required value="${esc(c?.text || '')}">
      <label for="cc-r">ROOM</label><input class="field" id="cc-r" name="r" maxlength="40" value="${esc(ch.room || '')}" placeholder="kitchen, bathroom 1…">
      <label>WHO</label><div class="seg">${people.map((p, i) => radio('who', i, esc(p.name).toUpperCase(), whoKey === String(i))).join('')}${radio('who', 'both', 'EITHER OF US', whoKey === 'both')}</div>
      <label>HOW OFTEN</label><div class="seg">${radio('sec', 'daily', 'EVERY DAY', ch.sec === 'daily')}${radio('sec', 'days', 'ON A SET DAY', ch.sec === 'days')}${radio('sec', 'weekly', 'ONCE A WEEK', ch.sec === 'weekly')}${radio('sec', 'turns', 'WEEKLY, TAKING TURNS', ch.sec === 'turns')}${radio('sec', 'deep', 'DEEP CLEAN', ch.sec === 'deep')}</div>
      <div data-show="days" style="margin-top:8px"><select class="field" name="day" aria-label="Day" style="max-width:220px">${[1, 2, 3, 4, 5, 6, 0].map(d => `<option value="${d}" ${ch.day === d ? 'selected' : ''}>${M.DAY_FULL[d]}</option>`).join('')}</select></div>
      <div data-show="deep" style="margin-top:8px"><select class="field" name="week" aria-label="Rotation week" style="max-width:220px">${[1, 2, 3, 4].map(w => `<option value="${w}" ${ch.week === w ? 'selected' : ''}>in rotation week ${w}</option>`).join('')}</select></div>
      <p class="dim" data-show="turns" style="font-size:13px;margin:8px 0 0">the person picked does it in weeks 1 and 3, the other in weeks 2 and 4.</p>
      <div class="actions">${c ? `<button type="button" class="btn vt warn" data-x="rm" style="margin-right:auto">REMOVE</button>` : ''}<button type="button" class="btn vt" data-x="cancel">CANCEL</button><button type="submit" class="btn solid vt">SAVE</button></div>
    </form>`, root => {
    const f = root.querySelector('#cch');
    const show = () => root.querySelectorAll('[data-show]').forEach(x => x.classList.toggle('hidden', x.dataset.show !== f.sec.value));
    f.addEventListener('change', show); show();
    root.querySelector('[data-x=cancel]').onclick = closeSheet;
    const rm = root.querySelector('[data-x=rm]');
    if (rm) rm.onclick = async () => { closeSheet(); await A.undoable('crm', () => C.removeChore(c.id)); toast(`removed · ${c.text}`, { undo: true }); };
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const who = f.who.value === 'both' ? 'both' : Number(f.who.value);
      const chore = { sec: f.sec.value, room: f.r.value.trim(), who, day: f.sec.value === 'days' ? Number(f.day.value) : null, week: f.sec.value === 'deep' ? Number(f.week.value) : null };
      if (f.sec.value === 'turns' && who === 'both') return toast('taking turns needs one person to start');
      closeSheet();
      if (c) { await A.undoable('cedit', () => C.editChore(c.id, { text: f.t.value, chore })); toast('saved', { undo: true }); }
      else { await A.undoable('cadd', () => C.addChore({ text: f.t.value, ...chore })); toast('chore added', { undo: true }); }
    });
  });
}

export function openBoardSettings() {
  const cur = C.current(); if (!cur) return;
  const [a, b] = cur.board.people;
  openSheet(`<h2>NAMES AND START</h2>
    <form class="form" id="cbs" autocomplete="off">
      <label for="cb-a">FIRST PERSON</label><input class="field" id="cb-a" name="a" maxlength="30" required value="${esc(a?.name || '')}">
      <label for="cb-am">THEIR LETTER</label><input class="field vt" id="cb-am" name="am" maxlength="1" required value="${esc(a?.mark || '')}" style="max-width:80px;font-size:22px">
      <label for="cb-b">SECOND PERSON</label><input class="field" id="cb-b" name="b" maxlength="30" required value="${esc(b?.name || '')}">
      <label for="cb-bm">THEIR LETTER</label><input class="field vt" id="cb-bm" name="bm" maxlength="1" required value="${esc(b?.mark || '')}" style="max-width:80px;font-size:22px">
      <label for="cb-s">ROTATION WEEK 1 STARTS</label><select class="field" id="cb-s" name="start">${mondayOptions(cur.board.start)}</select>
      <div class="actions"><button type="button" class="btn vt" data-x="cancel">CANCEL</button><button type="submit" class="btn solid vt">SAVE</button></div>
    </form>`, root => {
    const f = root.querySelector('#cbs');
    root.querySelector('[data-x=cancel]').onclick = closeSheet;
    f.addEventListener('submit', async e => {
      e.preventDefault();
      if (f.am.value.trim().toUpperCase() === f.bm.value.trim().toUpperCase()) return toast('pick two different letters');
      const people = [{ ...a, name: f.a.value.trim(), mark: f.am.value.trim().toUpperCase() }, { ...b, name: f.b.value.trim(), mark: f.bm.value.trim().toUpperCase() }];
      closeSheet();
      await A.undoable('cboard', () => C.editBoard({ people, start: f.start.value }));
      toast('saved', { undo: true });
    });
  });
}

export function openMenu() {
  const cur = C.current(); if (!cur) return;
  openSharedMenu(cur.list.id, { extra: [['cset', 'Names, letters and start week', openBoardSettings], ['cadd', 'Add a chore', () => openChore()]], board: true });
}
