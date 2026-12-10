// FRIDGE BOARD (v0.2.9) — the landscape "Midnight Glass" screen for the tablet on the fridge.
// Only a device switched to board mode shows it (SETTINGS → FRIDGE BOARD); phones never do.
//   top:   month name, the Kerem / Kenzie / Home tabs, the latest check-off, and a glass widget with
//          the weather and two clocks (home + a second city)
//   main:  the month (each day shows its events, to-dos due that day, set-day chores and deep-clean weeks, and
//          how far each person got) and, on the right, a card you swipe sideways (v0.3.0): the day's chores, the
//          day's plan (events, to-dos, habits), then one page per checklist. It follows the day you tap.
// The other person's events, to-dos, habits and checklists come from the household read (household.js), only if
// they turned that on in their settings; they show here read-only.
// A check-off here is credited to the person whose chore it is, so Kenzie can tap hers on a tablet signed in as Kerem.
import { S } from '../state.js';
import * as M from '../model.js';
import * as P from '../choreplan.js';
import * as C from '../chores.js';
import * as Shared from '../shared.js';
import { esc } from '../ui.js';
import * as H from '../household.js';
import * as Sync from '../sync.js';
import { logsFor } from '../state.js';

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// places for the weather and the clocks
export const PLACES = [
  ['San Diego', 'America/Los_Angeles', 32.83, -117.2],
  ['New York', 'America/New_York', 40.71, -74.01],
  ['Chicago', 'America/Chicago', 41.88, -87.63],
  ['Bar Harbor', 'America/New_York', 44.39, -68.2],
  ['London', 'Europe/London', 51.51, -0.13],
  ['Istanbul', 'Europe/Istanbul', 41.01, 28.98],
  ['Paris', 'Europe/Paris', 48.86, 2.35],
  ['Berlin', 'Europe/Berlin', 52.52, 13.4],
  ['Athens', 'Europe/Athens', 37.98, 23.73],
  ['Dubai', 'Asia/Dubai', 25.2, 55.27],
  ['Tokyo', 'Asia/Tokyo', 35.68, 139.69],
  ['Sydney', 'Australia/Sydney', -33.87, 151.21],
  ['Mexico City', 'America/Mexico_City', 19.43, -99.13],
  ['Honolulu', 'Pacific/Honolulu', 21.31, -157.86],
];
const place = name => PLACES.find(p => p[0] === name) || PLACES[0];

// ---------- this device's board settings (kept on the tablet only) ----------
const KEY = 'atomic.board';
const DEFAULTS = { on: false, home: 'San Diego', second: 'London', tab: 'home', showTasks: true, showPlans: true }; // the calendar filters (v0.3.0): Tasks = chores, to-dos, habits; Plans = events
let conf = null;
export function settings() {
  if (!conf) { try { conf = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { conf = { ...DEFAULTS }; } }
  return conf;
}
export function setSettings(patch) {
  conf = { ...settings(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(conf)); } catch { /* storage blocked: lasts until reload */ }
  if ('home' in patch) weather = null;
}
// the Android tablet app (native/) tags its browser with "AtomicFridge": there the board is always on
export const isNative = () => /AtomicFridge\//.test(navigator.userAgent);
export const isOn = () => isNative() || settings().on;

// ---------- weather (Open-Meteo: free, no key) — refreshed every 30 minutes, last result kept for offline ----------
let weather = null, weatherAt = 0, weatherBusy = false;
const WKEY = 'atomic.board.weather';
function loadCachedWeather() {
  try { const w = JSON.parse(localStorage.getItem(WKEY) || 'null'); if (w && w.place === settings().home) { weather = w; weatherAt = w.at || 0; } } catch { /* none */ }
}
export async function refreshWeather(onDone) {
  if (weatherBusy) return;
  if (!weather) loadCachedWeather();
  if (weather && Date.now() - weatherAt < 30 * 60_000) return;
  if (!navigator.onLine) return;
  weatherBusy = true;
  const [name, tz, lat, lon] = place(settings().home);
  try {
    const q = `latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&hourly=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&temperature_unit=fahrenheit&timezone=${encodeURIComponent(tz)}&forecast_days=2`;
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    const nowHour = j.current.time.slice(0, 13);
    const i0 = j.hourly.time.findIndex(t => t.slice(0, 13) >= nowHour);
    const next = [3, 6, 9].map(h => ({ t: j.hourly.time[i0 + h], temp: Math.round(j.hourly.temperature_2m[i0 + h]) })).filter(x => x.t);
    weather = { place: name, at: Date.now(), temp: Math.round(j.current.temperature_2m), code: j.current.weather_code,
      hi: Math.round(j.daily.temperature_2m_max[0]), lo: Math.round(j.daily.temperature_2m_min[0]), next };
    weatherAt = weather.at;
    try { localStorage.setItem(WKEY, JSON.stringify(weather)); } catch { /* fine */ }
    onDone?.();
  } catch (err) { console.warn('weather unavailable', err); } finally { weatherBusy = false; }
}
// WMO weather codes → plain words and an icon
function sky(code) {
  if (code === 0) return ['Clear', 'sun'];
  if (code <= 2) return ['Partly cloudy', 'partsun'];
  if (code === 3) return ['Cloudy', 'cloud'];
  if (code <= 48) return ['Fog', 'cloud'];
  if (code <= 67 || (code >= 80 && code <= 82)) return ['Rain', 'rain'];
  if (code <= 77 || code === 85 || code === 86) return ['Snow', 'rain'];
  return ['Storms', 'rain'];
}
const ICON = {
  sun: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  partsun: '<path d="M8 3v1.5M3.5 8H2M4.6 4.6l1 1M12.4 4.6l-1 1"/><path d="M5.5 10.5a3.5 3.5 0 0 1 6.3-2.6"/><path d="M8 20h9a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6 1.2A3.4 3.4 0 0 0 8 20Z"/>',
  cloud: '<path d="M7 19h10a4.5 4.5 0 0 0 .5-9 6 6 0 0 0-11.6 1.5A3.8 3.8 0 0 0 7 19Z"/>',
  rain: '<path d="M7 15h10a4.5 4.5 0 0 0 .5-9 6 6 0 0 0-11.6 1.5A3.8 3.8 0 0 0 7 15Z"/><path d="M8 18l-1 3M12 18l-1 3M16 18l-1 3"/>',
};
const icon = (k, size, color) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

// ---------- clocks ----------
function clock(tz) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(new Date());
  const get = t => parts.find(p => p.type === t)?.value || '';
  return { hm: `${get('hour')}:${get('minute')}`, ap: get('dayPeriod') };
}
function dateLine(tz) {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date());
}
// called every 20 seconds: change only the clock text, no full redraw
export function tick() {
  document.querySelectorAll('[data-bclock]').forEach(el => {
    const c = clock(el.dataset.bclock);
    el.innerHTML = `${c.hm}<span class="bap"> ${c.ap}</span>`;
  });
}

// ---------- the chores, seen from the board ----------
const tabWho = tab => (tab === 'k' ? 0 : tab === 'z' ? 1 : null);
const showsFor = (who, tab) => tab === 'home' || who === 'both' || who === tabWho(tab);
function tally(rows) {
  const t = [{ done: 0, total: 0 }, { done: 0, total: 0 }];
  for (const r of rows) for (const i of (r.who === 'both' ? [0, 1] : [r.who])) { t[i].total++; if (r.check) t[i].done++; }
  return t;
}
// who gets the credit when this chore is checked on the board
export function creditFor(choreId, k) {
  const cur = C.current(); if (!cur) return null;
  const c = cur.chores.find(x => x.id === choreId); if (!c) return null;
  let who = P.whoFor(c, cur.board, k);
  if (who === 'both') who = tabWho(settings().tab);
  return who === null || who === 'both' ? null : cur.board.people[who]?.sub || null;
}

// ---------- each person's own items (v0.3.0) ----------
// [{ idx, name, mine, atoms, logsFor }]: the tablet's own account, plus the other person if they share theirs
export function sources(cur) {
  const me = Shared.me();
  const others = (Sync.cachedHousehold()?.people || []).filter(o => o.sub !== me);
  const people = cur.board.people;
  const myIdx = cur.me ?? people.findIndex(p => p.sub && p.sub === me);
  const out = [];
  people.forEach((p, idx) => {
    if (idx === myIdx) { out.push({ idx, name: p.name, mine: true, atoms: S.atoms, logsFor }); return; }
    const o = others.find(x => x.sub === p.sub) || (!p.sub ? others[0] : null); // not on the schedule yet: the one person you share with
    if (o?.sharing) out.push({ idx, name: p.name, mine: false, atoms: o.atoms || [], logsFor: H.logIndex(o.logs) });
  });
  return out;
}
const forTab = (srcs, tab) => (tab === 'home' ? srcs : srcs.filter(x => x.idx === tabWho(tab)));
const whoCls = who => (who === 'both' ? 'pb' : 'p' + who);

function lastCheck(cur) {
  const ids = new Set(cur.chores.map(c => c.id));
  const latest = S.sitems.filter(i => i.kind === 'check' && i.done && !i.deletedAt && ids.has(i.of) && i.doneAt)
    .sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)))[0];
  if (!latest) return '';
  const c = cur.chores.find(x => x.id === latest.of);
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(latest.doneAt)) / 60000));
  const ago = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} h ago` : M.prettyDate(latest.doneAt.slice(0, 10));
  const by = C.checkedBy(cur, latest);
  return `${by === 'you' ? (Shared.myName() || 'You') : by} checked off “${c?.text || 'a chore'}” · ${ago}`;
}

function monthCells(cur, ym, sel, tab, srcs) {
  const real = M.todayKey();
  const first = `${ym}-01`;
  const lead = (M.weekday(first) + 6) % 7;
  const n = M.daysInMonth(first);
  const start = M.addDays(first, -lead);
  const total = Math.ceil((lead + n) / 7) * 7;
  let html = '';
  for (let i = 0; i < total; i++) {
    const k = M.addDays(start, i);
    const muted = k.slice(0, 7) !== ym;
    // the filters decide what the month shows: Tasks (chores, to-dos, habits and each person's count), Plans (events)
    const { showTasks, showPlans } = settings();
    const rows = showTasks ? C.forDay(cur, k).filter(r => showsFor(r.who, tab)) : [];
    const chips = [];
    const mine = muted || !(showTasks || showPlans) ? null : H.householdDay(srcs, k, real, { calendar: true });
    if (mine) {
      // events first (start time + name), then to-dos due that day
      if (showPlans) for (const e of mine.events) chips.push(`<span class="bchip ev ${whoCls(e.who)}"><b>${esc(H.shortTime(e.a.start))}</b> ${esc(e.a.title)}</span>`);
      if (showTasks) for (const t of mine.tasks) chips.push(`<span class="bchip td ${whoCls(t.who)} ${t.done ? 'done' : ''}">${esc(t.a.title)}</span>`);
    }
    if (!muted) {
      // set-day chores by name (cut at the first comma), and one "deep clean" chip on the Monday of a deep-clean week
      for (const r of rows.filter(x => x.c.chore.sec === 'days')) {
        const label = r.c.text.split(/,| \(/)[0];
        chips.push(`<span class="bchip ${r.who === 'both' ? 'pb' : 'p' + r.who} ${r.check ? 'done' : ''}"><b>${esc(P.markOf(cur.board, r.who))}</b> ${esc(label)}</span>`);
      }
      const deep = rows.filter(x => x.c.chore.sec === 'deep');
      if (deep.length && M.weekday(k) === 1) {
        chips.push(`<span class="bchip pb ${deep.every(x => x.check) ? 'done' : ''}">Deep clean · week ${P.rotationWeek(cur.board, k)}</span>`);
      }
    }
    const uniq = chips;
    const t = tally(rows);
    // habits and to-dos count toward each person's day too
    if (!muted && showTasks && k <= real) for (const src of srcs) {
      const d = H.dayOf(src, k, real, { calendar: true });
      for (const r of [...d.habits, ...d.tasks]) { t[src.idx].total++; if (r.done) t[src.idx].done++; }
    }
    const prog = muted || k > real ? '' : [0, 1].filter(j => t[j].total && (tab === 'home' || j === tabWho(tab)))
      .map(j => `<span class="bprog p${j} ${t[j].done === t[j].total ? 'full' : ''}">${esc(P.markOf(cur.board, j))} ${t[j].done}/${t[j].total}</span>`).join('');
    const cls = ['bday', muted ? 'muted' : '', k === real ? 'today' : '', k === sel ? 'sel' : ''].join(' ');
    html += `<button class="${cls}" data-action="boardday" data-date="${k}" aria-pressed="${k === sel}" aria-label="${esc(M.prettyDate(k))}">
      <span class="bnum">${Number(k.slice(8))}</span>${uniq.slice(0, 2).join('')}<span class="bprogs">${uniq.length > 2 ? `<span class="bmore">+${uniq.length - 2}</span>` : ''}${prog}</span></button>`;
  }
  return { html, rows: total / 7 };
}

function dayTitle(k) {
  const d = M.fromKey(k);
  return k === M.todayKey() ? 'Today' : `${DAY[d.getDay()]}, ${M.MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}`;
}

// page 1: the day's chores (the cleaning schedule)
function choresPage(cur, k, tab) {
  const real = M.todayKey();
  const rows = C.forDay(cur, k).filter(r => showsFor(r.who, tab));
  const done = rows.filter(r => r.check).length;
  const groups = [[0, P.nameOf(cur.board, 0), 'p0'], [1, P.nameOf(cur.board, 1), 'p1'], ['both', 'Home', 'pb']]
    .filter(([who]) => tab === 'home' || who === 'both' || who === tabWho(tab));
  const line = ({ c, check }) => `<li class="${check ? 'done' : ''}">
      <button class="bchk" data-action="boardcheck" data-id="${c.id}" data-date="${k}" ${k > real ? 'disabled' : ''} aria-pressed="${!!check}" aria-label="${check ? 'Uncheck' : 'Check'} ${esc(c.text)}">${check ? '✓' : ''}</button>
      <span class="btxt">${esc(c.text)}${check ? `<small>${esc(C.checkedBy(cur, check) === 'you' ? (Shared.myName() || 'you') : C.checkedBy(cur, check))}</small>` : c.chore.room ? `<small>${esc(c.chore.room)}</small>` : ''}</span></li>`;
  const body = groups.map(([who, name, cls]) => {
    const list = rows.filter(r => r.who === who).sort((a, b) => Number(!!a.check) - Number(!!b.check));
    if (!list.length) return '';
    return `<div class="bgroup ${cls}"><div class="bghead"><span>${esc(name)}</span><span>${list.filter(r => r.check).length} of ${list.length}</span></div><ul>${list.map(line).join('')}</ul></div>`;
  }).join('');
  const n = P.rotationWeek(cur.board, k);
  return { key: 'chores', label: 'Chores', html: `
    <div class="bthead"><h2>Chores</h2><span>${dayTitle(k)}${rows.length ? ` · ${done} of ${rows.length} done` : ''}${n ? ` · week ${n} of 4` : ''}</span></div>
    <div class="btlist">${body || `<p class="bnone">${n ? 'Nothing on this day.' : `The schedule starts ${esc(M.prettyDate(cur.board.start))}.`}</p>`}
    ${k > real && rows.length ? '<p class="bnone">These can be checked off on the day.</p>' : ''}</div>` };
}

// page 2: the day's plan — events, to-dos and habits for the people on this tab
function planPage(cur, k, tab, srcs) {
  const real = M.todayKey();
  const day = H.householdDay(srcs, k, real);
  const many = tab === 'home';
  const nameOf = who => (who === 'both' ? 'Both of you' : P.nameOf(cur.board, who));
  const by = r => (many ? `<small>${esc(nameOf(r.who))}</small>` : '');
  const ev = r => `<li class="bev ${whoCls(r.who)}"><span class="bevt">${esc(M.fmtTime(r.a.start))}${r.a.end ? `<small>${esc(M.fmtTime(r.a.end))}</small>` : ''}</span><i class="bbar"></i>
      <span class="btxt">${esc(r.a.title)}${by(r)}</span></li>`;
  const chk = (r, kind) => {
    const can = r.mine && k <= real;
    const src = srcs.find(x => x.idx === r.who);
    const extra = kind === 'habit' && r.a.target?.kind === 'count' && src ? `${src.logsFor(r.a.id).get(k)?.count || 0} of ${r.a.target.goal || 1}` : '';
    const sub = [many ? nameOf(r.who) : '', extra, r.mine ? '' : 'view only'].filter(Boolean).join(' · ');
    return `<li class="${r.done ? 'done' : ''} ${whoCls(r.who)}">
      <button class="bchk" data-action="boarditem" data-id="${esc(r.a.id)}" data-date="${k}" ${can ? '' : 'disabled'} aria-pressed="${r.done}" aria-label="${r.done ? 'Uncheck' : 'Check'} ${esc(r.a.title)}">${r.done ? '✓' : ''}</button>
      <span class="btxt">${esc(r.a.title)}${sub ? `<small>${esc(sub)}</small>` : ''}</span></li>`;
  };
  const sec = (title, rows, fn) => (rows.length ? `<div class="bgroup"><div class="bsec">${title}<span>${rows.filter(r => r.done).length ? `${rows.filter(r => r.done).length} of ${rows.length}` : rows.length}</span></div><ul>${rows.map(fn).join('')}</ul></div>` : '');
  const body = sec('Events', day.events, ev) + sec('To-dos', day.tasks, r => chk(r, 'task')) + sec('Habits', day.habits, r => chk(r, 'habit'));
  // the other person hasn't shared their items: say how
  const wanted = tab === 'home' ? [0, 1] : [tabWho(tab)];
  const missing = wanted.filter(i => cur.board.people[i] && !srcs.some(x => x.idx === i));
  const hint = missing.map(i => `<p class="bnone">${esc(P.nameOf(cur.board, i))}'s events, to-dos and habits show here once ${esc(P.nameOf(cur.board, i))} turns on “Show my to-dos, events, habits and checklists on the fridge board” in Atomic's settings.</p>`).join('');
  const total = day.events.length + day.tasks.length + day.habits.length;
  return { key: 'plan', label: 'Plan', html: `
    <div class="bthead"><h2>Plan</h2><span>${dayTitle(k)}${day.events.length ? ` · ${day.events.length} event${day.events.length === 1 ? '' : 's'}` : ''}</span></div>
    <div class="btlist">${body || `<p class="bnone">Nothing planned${k === real ? ' today' : ''}.</p>`}${hint}${total && k > real ? '<p class="bnone">To-dos and habits can be checked off on the day.</p>' : ''}</div>` };
}

// pages 3+: checklists — the lists you share, then each person's own open checklists
function listPages(cur, tab, srcs) {
  const pages = [];
  for (const l of Shared.liveLists()) {
    const items = Shared.itemsOf(l.id);
    const open = items.filter(i => !i.done), done = items.filter(i => i.done);
    const line = i => `<li class="${i.done ? 'done' : ''} pb"><button class="bchk" data-action="boardsitem" data-id="${esc(i.id)}" aria-pressed="${!!i.done}" aria-label="${i.done ? 'Uncheck' : 'Check'} ${esc(i.text)}">${i.done ? '✓' : ''}</button>
      <span class="btxt">${esc(i.text)}${i.done ? `<small>${esc(Shared.whoChecked(l, i) === 'you' ? (Shared.myName() || 'you') : Shared.whoChecked(l, i))}</small>` : ''}</span></li>`;
    pages.push({ key: 'l:' + l.id, label: l.title, html: `
      <div class="bthead"><h2>${esc(l.title)}</h2><span>Shared · ${open.length ? `${open.length} to go` : 'all done'}</span></div>
      <div class="btlist"><div class="bgroup"><ul>${[...open, ...done].map(line).join('') || '<li class="bnone">Empty. Say “Alexa, ask atomic base to add milk to ' + esc(l.title.toLowerCase()) + '”.</li>'}</ul></div></div>` });
  }
  for (const src of forTab(srcs, tab)) {
    for (const { a, who, mine } of H.listsOf(src)) {
      const items = a.items || [];
      const left = items.filter(i => !i.done).length;
      const line = i => `<li class="${i.done ? 'done' : ''} ${whoCls(who)}"><button class="bchk" data-action="boardlitem" data-atom="${esc(a.id)}" data-id="${esc(i.id)}" ${mine ? '' : 'disabled'} aria-pressed="${!!i.done}" aria-label="${i.done ? 'Uncheck' : 'Check'} ${esc(i.text)}">${i.done ? '✓' : ''}</button>
        <span class="btxt">${esc(i.text)}</span></li>`;
      pages.push({ key: 'a:' + a.id, label: a.title, html: `
        <div class="bthead"><h2>${esc(a.title)}</h2><span>${esc(src.name)}'s${mine ? '' : ' · view only'} · ${left ? `${left} to go` : 'all done'}</span></div>
        <div class="btlist"><div class="bgroup ${whoCls(who)}"><ul>${[...items].sort((x, y) => Number(!!x.done) - Number(!!y.done)).map(line).join('') || '<li class="bnone">Empty.</li>'}</ul></div></div>` });
    }
  }
  return pages.slice(0, 10);
}

// the right-hand card: swipe sideways between pages (or tap a dot); it stays on the same page when the board redraws
function panel(cur, k, tab, srcs) {
  const pages = [choresPage(cur, k, tab), planPage(cur, k, tab, srcs), ...listPages(cur, tab, srcs)];
  const at = Math.max(0, pages.findIndex(p => p.key === S.ui.boardPage));
  return `<section class="btoday bcarwrap glass" aria-label="${esc(M.prettyDate(k))}" aria-roledescription="carousel">
    <div class="bcar" data-bcar>${pages.map((p, i) => `<div class="bpage" data-key="${esc(p.key)}" role="group" aria-roledescription="page" aria-label="${esc(p.label)}, ${i + 1} of ${pages.length}">${p.html}</div>`).join('')}</div>
    <div class="bfoot"><div class="bdots">${pages.map((p, i) => `<button data-action="boardpage" data-key="${esc(p.key)}" class="${i === at ? 'on' : ''}" aria-label="${esc(p.label)}" aria-current="${i === at}"></button>`).join('')}</div>
      <span class="bplabel">${esc(pages[at].label)}</span>
      ${k !== M.todayKey() ? '<button class="bpill" data-action="boardtoday">Back to today</button>' : ''}</div>
  </section>`;
}

// after each redraw: put the card back on the page it was on, and follow swipes
export function afterRender(root) {
  const car = root.querySelector('[data-bcar]');
  if (!car) return;
  const pages = [...car.children];
  const dots = [...root.querySelectorAll('.bdots button')];
  const label = root.querySelector('.bplabel');
  const mark = n => {
    dots.forEach((d, i) => { d.classList.toggle('on', i === n); d.setAttribute('aria-current', String(i === n)); });
    if (label) label.textContent = pages[n]?.getAttribute('aria-label')?.replace(/, \d+ of \d+$/, '') || '';
  };
  const at = Math.max(0, pages.findIndex(p => p.dataset.key === S.ui.boardPage));
  car.scrollLeft = at * car.clientWidth;
  let t = null;
  car.addEventListener('scroll', () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const n = Math.round(car.scrollLeft / Math.max(1, car.clientWidth));
      S.ui.boardPage = pages[n]?.dataset.key || null;
      mark(n);
    }, 90);
  }, { passive: true });
}
export function showPage(key) {
  const car = document.querySelector('[data-bcar]');
  if (!car) return;
  const n = [...car.children].findIndex(p => p.dataset.key === key);
  if (n >= 0) car.scrollTo({ left: n * car.clientWidth, behavior: 'smooth' });
}

function widget() {
  const s = settings();
  const [homeName, homeTz] = place(s.home);
  const [secName, secTz] = place(s.second);
  const w = weather && weather.place === homeName ? weather : null;
  const [word, ic] = w ? sky(w.code) : ['', 'cloud'];
  const hc = clock(homeTz), sc = clock(secTz);
  const hrs = w ? w.next.map(x => `<span>${Number(x.t.slice(11, 13)) % 12 || 12}${Number(x.t.slice(11, 13)) < 12 ? 'a' : 'p'} ${x.temp}°</span>`).join('') : '';
  return `<div class="bwidget glass">
    <div class="bwtop">
      <div class="bwx">${icon(ic, 40, '#ffd36e')}<div>
        <div class="btemp">${w ? `${w.temp}°` : '--°'}</div>
        <div class="bsub">${w ? `${word} · H ${w.hi}° L ${w.lo}°` : 'weather unavailable'}</div></div></div>
      <div class="bwclock"><div class="btime" data-bclock="${homeTz}">${hc.hm}<span class="bap"> ${hc.ap}</span></div>
        <div class="bsub">${esc(homeName)} · ${esc(dateLine(homeTz))}</div></div>
    </div>
    <div class="bwbottom"><div class="bhours">${hrs}</div>
      <div class="bsecond"><span>${esc(secName)} </span><b data-bclock="${secTz}">${sc.hm}<span class="bap"> ${sc.ap}</span></b></div></div>
  </div>`;
}

export function render() {
  const s = settings();
  const cur = C.current();
  const ym = S.ui.boardMonth || M.todayKey().slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  const tab = s.tab;
  const tabs = cur ? [['k', cur.board.people[0]?.name || 'Person 1'], ['z', cur.board.people[1]?.name || 'Person 2'], ['home', 'Home']] : [['home', 'Home']];
  const head = `<div class="bhead">
      <div class="btitle"><h1>${M.MONTHS[m - 1]}</h1><span>${y}</span>
        <span class="bnav"><button data-action="boardmonth" data-n="-1" aria-label="Previous month">‹</button><button data-action="boardmonth" data-n="1" aria-label="Next month">›</button></span></div>
      <div class="brow"><div class="btabs glass" role="tablist">${tabs.map(([t, label]) => `<button role="tab" data-action="boardtab" data-tab="${t}" class="${tab === t ? 'on' : ''}" aria-selected="${tab === t}">${esc(label)}</button>`).join('')}</div>
        ${cur ? `<div class="bfilters glass" role="group" aria-label="Show on the calendar">${[['showTasks', 'Tasks'], ['showPlans', 'Plans']].map(([key, label]) =>
          `<button data-action="boardfilter" data-key="${key}" class="${s[key] ? 'on' : ''}" aria-pressed="${!!s[key]}"><i aria-hidden="true">${s[key] ? '✓' : ''}</i>${label}</button>`).join('')}</div>` : ''}
        ${cur && lastCheck(cur) ? `<div class="bfeed glass">${esc(lastCheck(cur))}</div>` : ''}</div>
    </div>`;
  let main;
  if (!cur) {
    main = `<div class="bmain"><div class="bempty glass"><h2>No household schedule yet</h2>
      <p>Set up the cleaning schedule on a phone (SETTINGS → CLEANING SCHEDULE), or sign in here with the account that has it. It will show up on this board by itself.</p>
      <button class="bpill" data-action="boardmenu">Board settings</button></div></div>`;
  } else {
    const sel = S.ui.boardDay || M.todayKey();
    const srcs = forTab(sources(cur), tab);
    const cells = monthCells(cur, ym, sel, tab, srcs);
    main = `<div class="bmain">
      <section class="bcal glass" aria-label="Month">
        <div class="bweek">${WEEK.map(w => `<span>${w}</span>`).join('')}</div>
        <div class="bgrid" style="grid-template-rows:repeat(${cells.rows},minmax(0,1fr))">${cells.html}</div>
      </section>
      ${panel(cur, sel, tab, srcs)}
    </div>`;
  }
  return `<div class="board">
    <div class="bglow a" aria-hidden="true"></div><div class="bglow b" aria-hidden="true"></div>
    <div class="btop">${head}${widget()}</div>
    ${main}
    <button class="bmenu" data-action="boardmenu" aria-label="Board settings">⋯</button>
  </div>`;
}

export function settingsSheet() {
  const s = settings();
  const opts = sel => PLACES.map(([n]) => `<option ${n === sel ? 'selected' : ''}>${esc(n)}</option>`).join('');
  return `<h2>FRIDGE BOARD</h2>
    <form id="bset" class="form">
      <label for="b-home">WEATHER AND MAIN CLOCK</label><select class="field" id="b-home" name="home">${opts(s.home)}</select>
      <label for="b-second">SECOND CLOCK</label><select class="field" id="b-second" name="second">${opts(s.second)}</select>
      <div class="actions"><button class="btn solid vt" type="submit">SAVE</button></div>
    </form>
    <div class="actions" style="flex-wrap:wrap;justify-content:flex-start">
      <button class="btn vt" data-action="syncnow">SYNC NOW</button>
      <button class="btn vt" data-action="boardsys">OPEN SETTINGS</button>
      ${isNative() ? '' : '<button class="btn vt" data-action="boardoff">STOP USING AS THE BOARD</button>'}
    </div>
    <p class="dim" style="font-size:13px">These choices stay on this tablet. The board checks for changes from your phones every minute.</p>`;
}
