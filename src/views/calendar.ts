// Calendar: events from multiple Meridian calendars and due tasks, seen as a month
// or a week, with the chosen day opened beside it. Each day can also hold a journal
// note, and calendars can be filtered or managed from the strip above the grid.

import { store } from '../core/store.ts';
import { esc, today, addDays, addMonths, startOfWeek, parseYmd, fmtDate, fmtTime, relDay, debounce, pad, toMinutes, fromMinutes, WEEKDAYS, MONTHS } from '../core/util.ts';
import { eventsOn, tasksOn, sortTasks, addTaskFromText, addNote, habitDue, calendarOf, eventColor } from '../core/model.ts';
import { icon } from '../ui/icons.ts';
import { viewHead, taskRow, bindTasks, openEventEditor, colorVar } from '../ui/parts.ts';
import { calendarFilterBar, openCalendarManager } from '../ui/calendars.ts';
import { promptDialog } from '../ui/overlay.ts';

let sel = today();
let cursor = `${today().slice(0, 7)}-01`;
let mode = 'month'; // 'month' | 'week'

const HOUR_FROM = 6;
const HOUR_TO = 23;
const HOUR_PX = 48;

const journalFor = (day) => store.data.notes.find((n) => n.journal && n.date === day && !n.locked);
const calName = (ev) => calendarOf(ev.calendarId).name;
const calTitle = (ev) => (store.data.calendars.length > 1 ? `${ev.title} · ${calName(ev)}` : ev.title);

function monthGrid() {
  const { weekStart } = store.data.settings;
  const first = parseYmd(cursor);
  const start = startOfWeek(cursor, weekStart);
  const offset = (first.getDay() - weekStart + 7) % 7;
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const rows = Math.ceil((offset + daysInMonth) / 7);
  const day = today();

  const cells = Array.from({ length: rows * 7 }, (_, i) => {
    const d = addDays(start, i);
    const events = eventsOn(d);
    const tasks = sortTasks(tasksOn(d)).sort((a, b) => Number(a.done) - Number(b.done));
    const eventLabel = (e) => `${e.title} · ${calName(e)}`;
    const chips = [
      ...events.map((e) => `<span class="cal-chip" data-ev="${e.id}" style="--c: ${colorVar(eventColor(e))}" title="${esc(eventLabel(e))}" role="img" aria-label="${esc(eventLabel(e))}">${esc(e.title)}</span>`),
      ...tasks.map((t) => `<span class="cal-chip task ${t.done ? 'done' : ''}">${esc(t.title)}</span>`),
    ];
    const shown = chips.length > 3 ? chips.slice(0, 2) : chips;
    const count = events.length + tasks.length;
    const when = fmtDate(d, { long: true });
    return `
      <div class="cal-day">
        <button class="cal-cell ${d.slice(0, 7) === cursor.slice(0, 7) ? '' : 'out'} ${d === day ? 'today' : ''} ${d === sel ? 'sel' : ''}" data-date="${d}"
          aria-label="${esc(when)}${count ? `, ${count} item${count === 1 ? '' : 's'}` : ''}" aria-pressed="${d === sel}">
          <span class="cal-top"><span class="cal-num">${parseYmd(d).getDate()}</span>${journalFor(d) ? `<span class="cal-marks" title="Journal note">${icon('note', 13)}</span>` : ''}</span>
          ${shown.join('')}
          ${chips.length > shown.length ? `<span class="cal-more">+${chips.length - shown.length} more</span>` : ''}
        </button>
        ${d === sel ? `<button type="button" class="cal-add" data-new-event-day="${d}" aria-label="New event on ${esc(when)}" title="New event on ${esc(when)}">${icon('plus', 14)}</button>` : ''}
      </div>`;
  });

  return `
    <div class="cal">
      <div class="cal-week">${Array.from({ length: 7 }, (_, i) => `<span>${WEEKDAYS[(i + weekStart) % 7].slice(0, 3)}</span>`).join('')}</div>
      <div class="cal-grid">${cells.join('')}</div>
    </div>`;
}

/** A seven-day time grid; clicking an empty slot starts an event there. */
function weekGrid() {
  const { weekStart, hour12 } = store.data.settings;
  const start = startOfWeek(sel, weekStart);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const hours = Array.from({ length: HOUR_TO - HOUR_FROM }, (_, i) => `<span>${fmtTime(`${pad(HOUR_FROM + i)}:00`, hour12)}</span>`).join('');
  const lines = Array.from({ length: HOUR_TO - HOUR_FROM }, (_, i) => `<i class="wk-gridline" style="top:${i * HOUR_PX}px"></i>`).join('');
  const height = (HOUR_TO - HOUR_FROM) * HOUR_PX;

  const columns = days.map((d) => {
    const events = eventsOn(d);
    const allDay = events.filter((e) => !e.start);
    const timed = events.filter((e) => e.start);
    const blocks = timed.map((e) => {
      const s = e.end && toMinutes(e.end) > toMinutes(e.start) ? toMinutes(e.end) : toMinutes(e.start) + 60;
      const top = Math.max(0, (toMinutes(e.start) - HOUR_FROM * 60) / 60 * HOUR_PX);
      const h = Math.max(24, (s - toMinutes(e.start)) / 60 * HOUR_PX);
      return `<button class="wk-ev" data-ev="${e.id}" style="--c: ${colorVar(eventColor(e))};top:${top}px;height:${h}px"
        title="${esc(calTitle(e))}">${store.data.calendars.length > 1 ? `<i class="dot" style="--c: ${colorVar(eventColor(e))}"></i>` : ''}<b>${esc(e.title)}</b><small>${esc(calName(e))} · ${fmtTime(e.start, hour12)}</small></button>`;
    }).join('');
    return `
      <div class="wk-col ${d === today() ? 'today' : ''} ${d === sel ? 'sel' : ''}">
        <button class="wk-head" data-date="${d}" aria-label="${esc(fmtDate(d, { long: true }))}" aria-pressed="${d === sel}">
          <span>${WEEKDAYS[parseYmd(d).getDay()].slice(0, 3)}</span><b>${parseYmd(d).getDate()}</b>
        </button>
        <div class="wk-allday">${allDay.map((e) => `<button class="cal-chip" data-ev="${e.id}" style="--c: ${colorVar(eventColor(e))}" title="${esc(`${e.title} · ${calName(e)}`)}" aria-label="${esc(`${e.title} · ${calName(e)}`)}">${esc(e.title)}</button>`).join('')}</div>
        <div class="wk-body" data-slot-date="${d}" style="height:${height}px">
          ${lines}
          ${blocks}
        </div>
      </div>`;
  }).join('');
  return `
    <div class="week">
      <div class="wk-gutter">
        <div class="wk-head"></div>
        <div class="wk-allday-label">All day</div>
        <div class="wk-hour-labels" style="height:${height}px">${hours}</div>
      </div>
      <div class="wk-days">${columns}</div>
    </div>`;
}

function dayPanel() {
  const { hour12 } = store.data.settings;
  const events = eventsOn(sel);
  const tasks = sortTasks(tasksOn(sel)).sort((a, b) => Number(a.done) - Number(b.done));
  const habits = store.data.habits.filter((h) => !h.archived && habitDue(h, sel));
  const kept = habits.filter((h) => h.log[sel]).length;
  const journal = journalFor(sel);
  const many = store.data.calendars.length > 1;
  const when = (e) => (e.start ? `${fmtTime(e.start, hour12)}${e.end ? ` – ${fmtTime(e.end, hour12)}` : ''}` : e.endDate ? `Until ${fmtDate(e.endDate, { weekday: false })}` : 'All day');
  return `
    <aside class="day-panel card" aria-label="Selected day">
      <h2>${esc(fmtDate(sel, { long: true }))}</h2>
      <p class="muted">${esc(relDay(sel))}${habits.length && sel <= today() ? ` · ${kept} of ${habits.length} habits kept` : ''}</p>
      <section>
        <h3>Events <button class="btn small" data-new-event>${icon('plus', 14)}Event</button></h3>
        ${events.map((e) => `
          <div class="ev-row" data-ev="${e.id}" style="--c: ${colorVar(eventColor(e))}" role="button" tabindex="0">
            <div class="grow"><b>${esc(e.title)}</b><small>${esc(when(e))}${e.place ? ` · ${esc(e.place)}` : ''}${e.repeat ? ' · repeats' : ''}${many ? ` · ${esc(calName(e))}` : ''}</small></div>
          </div>`).join('') || '<p class="muted" style="font-size:13px">No events.</p>'}
      </section>
      <section>
        <h3>Tasks <button class="btn small" data-new-task>${icon('plus', 14)}Task</button></h3>
        ${tasks.map((t) => taskRow(t, { showDue: false })).join('') || '<p class="muted" style="font-size:13px">Nothing due.</p>'}
      </section>
      <section>
        <h3>Journal</h3>
        <textarea data-journal placeholder="A few lines about this day…" aria-label="Journal for this day">${esc(journal?.body || '')}</textarea>
      </section>
    </aside>`;
}

function html() {
  const first = parseYmd(cursor);
  const last = mode === 'week' ? addDays(startOfWeek(sel, store.data.settings.weekStart), 6) : addMonths(cursor, 1);
  const title = mode === 'week'
    ? `${fmtDate(startOfWeek(sel, store.data.settings.weekStart), { weekday: false })} – ${fmtDate(last, { weekday: false })}`
    : `${MONTHS[first.getMonth()]} ${first.getFullYear()}`;
  const actions = `
    <div class="seg" role="tablist" aria-label="Calendar view">
      <button data-mode="month" class="${mode === 'month' ? 'on' : ''}" role="tab" aria-selected="${mode === 'month'}">Month</button>
      <button data-mode="week" class="${mode === 'week' ? 'on' : ''}" role="tab" aria-selected="${mode === 'week'}">Week</button>
    </div>
    <button class="icon-btn" data-step="-1" aria-label="Previous ${mode}">${icon('left')}</button>
    <button class="btn" data-goto-today>Today</button>
    <button class="icon-btn" data-step="1" aria-label="Next ${mode}">${icon('right')}</button>
    <button class="btn primary" data-new-event aria-label="New event">${icon('plus', 18)}<span class="only-desktop">Event</span></button>`;
  return `
    ${viewHead(title, '', actions)}
    ${calendarFilterBar()}
    <div class="cal-layout ${mode === 'week' ? 'week-layout' : ''}">${mode === 'week' ? weekGrid() : monthGrid()}${dayPanel()}</div>`;
}

export function mount(el, param) {
  sel = /^\d{4}-\d{2}-\d{2}$/.test(param || '') ? param : today();
  cursor = `${sel.slice(0, 7)}-01`;
  mode = store.data.ui.calMode === 'week' ? 'week' : 'month';
  const render = () => { el.innerHTML = html(); };
  bindTasks(el, 'calendar', render);

  const newEvent = (day = sel, start = null) => openEventEditor(null, {
    defaults: { date: day, start: start || '09:00', end: start ? fromMinutes(toMinutes(start) + 60) : '10:00' },
    onClose: render,
  });

  // The journal saves as you type; an emptied one is removed rather than kept blank.
  const saveJournal = debounce((day, text) => {
    let note = journalFor(day);
    if (!text.trim()) {
      if (note) store.data.notes = store.data.notes.filter((n) => n !== note);
    } else {
      note ||= addNote({ title: fmtDate(day, { long: true }), date: day, journal: true, color: 'sand' });
      note.body = text;
      note.updated = Date.now();
    }
    store.commit('calendar');
  }, 400);

  const act = async (e) => {
    const target = (e.target as Element);
    const pick = (name) => (target.closest(`[data-${name}]`) as HTMLElement|null);
    if (pick('mode')) {
      mode = pick('mode').dataset.mode;
      store.data.ui.calMode = mode;
      store.touch();
      render();
      return;
    }
    if (pick('step')) {
      saveJournal.flush();
      const step = Number(pick('step').dataset.step);
      if (mode === 'week') { sel = addDays(sel, step * 7); cursor = `${sel.slice(0, 7)}-01`; }
      else cursor = addMonths(cursor, step);
      render();
      return;
    }
    if (pick('cal-toggle')) {
      const cal = calendarOf(pick('cal-toggle').dataset.calToggle);
      cal.visible = !cal.visible;
      store.commit('calendar');
      render();
      return;
    }
    if (pick('manage-calendars')) { saveJournal.flush(); openCalendarManager({ onClose: render }); return; }
    if (pick('new-event-day')) {
      saveJournal.flush();
      newEvent(pick('new-event-day').dataset.newEventDay);
      return;
    }
    if (pick('date')) {
      sel = pick('date').dataset.date;
      if (sel.slice(0, 7) !== cursor.slice(0, 7)) cursor = `${sel.slice(0, 7)}-01`;
      saveJournal.flush();
      render();
      (el.querySelector(`[data-date="${sel}"]`) as HTMLElement|null)?.focus({ preventScroll: true });
      return;
    }
    if (pick('goto-today')) { saveJournal.flush(); sel = today(); cursor = `${sel.slice(0, 7)}-01`; render(); return; }
    if (pick('new-event')) { newEvent(); return; }
    if (pick('ev')) {
      const ev = store.data.events.find((x) => x.id === pick('ev').dataset.ev);
      if (ev) openEventEditor(ev, { onClose: render });
      return;
    }
    if (pick('slot-date')) {
      const slot = pick('slot-date');
      const rect = slot.getBoundingClientRect();
      const mins = HOUR_FROM * 60 + Math.round(((e.clientY - rect.top) / HOUR_PX * 60) / 15) * 15;
      newEvent(slot.dataset.slotDate, fromMinutes(Math.min(22 * 60 + 45, Math.max(HOUR_FROM * 60, mins))));
      return;
    }
    if (pick('new-task')) {
      const text = await promptDialog(`Task for ${fmtDate(sel, { weekday: false })}`, { placeholder: 'What needs doing?', ok: 'Add' });
      if (text?.trim()) {
        const task = addTaskFromText(text);
        if (task && !task.due) task.due = sel;
        store.commit('calendar');
        render();
      }
    }
  };
  el.addEventListener('click', act);
  el.addEventListener('dblclick', (e) => {
    const cell = ((e.target as Element).closest('[data-date]') as HTMLElement|null);
    if (cell && !(e.target as Element).closest('[data-ev]')) newEvent(cell.dataset.date);
  });
  el.addEventListener('keydown', (e) => {
    const target = (e.target as HTMLElement);
    if ((e.key === 'Enter' || e.key === ' ') && target.matches('[data-ev]')) { e.preventDefault(); act(e); return; }
    // Arrow keys walk the month.
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step && target.matches('[data-date]')) {
      e.preventDefault();
      sel = addDays(target.dataset.date, step);
      cursor = `${sel.slice(0, 7)}-01`;
      render();
      (el.querySelector(`[data-date="${sel}"]`) as HTMLElement|null)?.focus();
    }
  });
  el.addEventListener('input', (e) => {
    const area = (e.target as HTMLTextAreaElement);
    if (area.matches('[data-journal]')) saveJournal(sel, area.value);
  });

  render();
  return {
    // Redrawing would throw away the journal box mid-sentence, so leave it be while it has the cursor.
    refresh: () => { if (!(document.activeElement as Element|null)?.matches?.('[data-journal]')) render(); },
    destroy: () => saveJournal.flush(),
    create: () => newEvent(),
  };
}
