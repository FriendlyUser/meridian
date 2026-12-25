// Progress: the level earned so far, the current run of active days, and what each
// recent day held. One range control scopes every chart on the page.

import { store } from '../core/store.ts';
import { esc, today, parseYmd, fmtDate, fmtDuration, WEEKDAYS } from '../core/util.ts';
import { levelInfo, dayStats, dayStreak, habitStreak, XP } from '../core/model.ts';
import { viewHead, barChart, lastDays } from '../ui/parts.ts';
import { icon } from '../ui/icons.ts';

const RANGES = [7, 14, 30];

type Step = { label: string; short: string; done: boolean; href?: string; act?: string };

/** Five concrete first milestones, all derived from this device's store. */
function progressionSteps(): Step[] {
  const habit3 = store.data.habits.some((h) => !h.archived && habitStreak(h) >= 3);
  return [
    { label: 'Add your first task', short: 'Tasks', done: store.data.tasks.length > 0, href: '#/tasks' },
    { label: 'Put something on the calendar', short: 'Calendar', done: store.data.events.length > 0, href: '#/calendar' },
    { label: 'Keep a habit 3 days in a row', short: 'Habits', done: habit3, href: '#/habits' },
    { label: 'Finish a focus session', short: 'Focus', done: store.data.sessions.length > 0, href: '#/focus' },
    { label: 'Save a backup', short: 'Settings', done: !!store.data.settings.lastBackup, act: 'settings' },
  ];
}

function progressionCard(lv: ReturnType<typeof levelInfo>) {
  const steps = progressionSteps();
  const next = steps.findIndex((s) => !s.done);
  const doneCount = steps.filter((s) => s.done).length;
  return `
    <section class="card" style="margin-bottom:20px">
      <div class="card-title">${icon('bolt', 18)} Your progression <span class="muted">${doneCount} of ${steps.length} done</span></div>
      <div style="display:grid;gap:8px">
        ${steps.map((s, i) => {
          const isNext = i === next;
          const action = s.act
            ? `<button class="btn small ${isNext ? 'primary' : 'quiet'}" data-act="${s.act}">Open settings</button>`
            : `<a class="btn small ${isNext ? 'primary' : 'quiet'}" href="${s.href}">Go to ${s.short}</a>`;
          return `
            <div class="row" style="padding:8px 10px;border-radius:10px;background:${isNext ? 'var(--accent-soft)' : 'color-mix(in srgb, var(--ink) 4%, transparent)'}">
              <span class="meta" style="${s.done ? 'background:var(--accent);color:var(--accent-ink)' : ''}" aria-hidden="true">${s.done ? icon('check', 12) : i + 1}</span>
              <div class="grow"><b>${esc(s.label)}</b>${isNext ? '<span class="meta" style="margin-left:6px">Next step</span>' : ''}</div>
              ${s.done ? '<span class="muted" style="font-size:12px">Done</span>' : action}
            </div>`;
        }).join('')}
      </div>
      <p class="muted" style="margin:14px 0 0;font-size:13px"><b>How levels work</b> · Earn ${XP.task} points for a task (+${XP.urgent} urgent, +${XP.high} high priority), ${XP.subtask} for a step, ${XP.habit} for a habit check-in and ${XP.focusMinute} for each focus minute. You have ${lv.xp.toLocaleString()} points — ${lv.toNext.toLocaleString()} more to reach level ${lv.level + 1}.</p>
    </section>`;
}

function html() {
  const u = store.data.ui;
  const range = RANGES.includes(u.progressRange) ? u.progressRange : 14;
  const lv = levelInfo();
  const days = lastDays(range).map(dayStats);
  const sum = (key) => days.reduce((n, d) => n + d[key], 0);
  const streak = dayStreak();
  const allTasks = store.data.tasks.filter((t) => t.done && !t.parentId).length;
  const allFocus = store.data.sessions.reduce((n, s) => n + s.minutes, 0);
  const allHabits = store.data.habits.reduce((n, h) => n + Object.keys(h.log).length, 0);

  const label = (d, i) => {
    const date = parseYmd(d.day);
    if (range <= 7) return WEEKDAYS[date.getDay()].slice(0, 2);
    // On longer ranges, name every few days so the labels have room.
    return (range - 1 - i) % (range > 14 ? 5 : 2) === 0 ? String(date.getDate()) : '';
  };
  const chart = (key, name, format) => barChart(
    days.map((d, i) => ({ label: label(d, i), value: d[key], tip: fmtDate(d.day), today: d.day === today() })),
    { name, format },
  );
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  return `
    ${viewHead('Progress', 'What you have got done, all on this device.')}
    <div class="stats" style="margin-bottom:20px">
      <div class="stat hero" style="grid-column: span 2">
        <div class="stat-label">Level</div>
        <div class="stat-value">${lv.level}</div>
        <div class="meter" style="margin:8px 0 6px" role="img" aria-label="${Math.round(lv.pct * 100)}% of the way to level ${lv.level + 1}"><i style="width:${Math.round(lv.pct * 100)}%"></i></div>
        <div class="stat-note">${lv.xp.toLocaleString()} points · ${lv.toNext.toLocaleString()} to level ${lv.level + 1}</div>
      </div>
      <div class="stat"><div class="stat-label">Active days in a row</div><div class="stat-value">${streak}</div><div class="stat-note">${streak ? 'Keep it going' : 'Starts with one thing today'}</div></div>
      <div class="stat"><div class="stat-label">Tasks completed</div><div class="stat-value">${allTasks.toLocaleString()}</div><div class="stat-note">all time</div></div>
      <div class="stat"><div class="stat-label">Time focused</div><div class="stat-value">${fmtDuration(allFocus)}</div><div class="stat-note">all time</div></div>
      <div class="stat"><div class="stat-label">Habit check-ins</div><div class="stat-value">${allHabits.toLocaleString()}</div><div class="stat-note">all time</div></div>
    </div>
    ${progressionCard(lv)}
    <div class="row" style="margin-bottom:14px">
      <div class="seg" role="tablist" aria-label="Range">${RANGES.map((r) => `<button data-range="${r}" class="${r === range ? 'on' : ''}" role="tab" aria-selected="${r === range}">Last ${r} days</button>`).join('')}</div>
    </div>
    <div class="stack">
      <section class="card">
        <div class="chart-title">Tasks completed</div>
        <div class="chart-sub">${plural(sum('tasks'), 'task')} in the last ${range} days</div>
        ${chart('tasks', 'Tasks completed per day', (v) => plural(v, 'task'))}
      </section>
      <section class="card">
        <div class="chart-title">Focus time</div>
        <div class="chart-sub">${fmtDuration(sum('focus'))} in the last ${range} days</div>
        ${chart('focus', 'Focus minutes per day', (v) => `${v} min`)}
      </section>
      <section class="card">
        <div class="chart-title">Habits kept</div>
        <div class="chart-sub">${plural(sum('habits'), 'check-in')} in the last ${range} days</div>
        ${chart('habits', 'Habit check-ins per day', (v) => plural(v, 'check-in'))}
      </section>
    </div>`;
}

export function mount(el) {
  const render = () => { el.innerHTML = html(); };
  el.addEventListener('click', (e) => {
    const btn = ((e.target as Element).closest('[data-range]') as HTMLElement|null);
    if (!btn) return;
    store.data.ui.progressRange = Number(btn.dataset.range);
    store.touch();
    render();
  });
  render();
  return { refresh: render };
}
