// Multi-calendar UI: the filter strip on the Calendar screen, the manager dialog,
// and local .ics / .json calendar export and reimport.

import { store } from '../core/store.ts';
import { esc, today, COLORS } from '../core/util.ts';
import { calendars, calendarOf, addCalendar, deleteCalendar, REMINDER_LEADS } from '../core/model.ts';
import { calendarToIcs, calendarToJson, icsToCalendar, jsonToCalendar, importIntoCalendar } from '../core/ical.ts';
import { saveCalendarFile, pickCalendarFile } from '../platform/CalendarFiles.ts';
import { colorVar } from './parts.ts';
import { icon } from './icons.ts';
import { openModal, confirmDialog, toast } from './overlay.ts';

/** The row of calendar toggles above the month/week grid. */
export function calendarFilterBar() {
  return `
    <div class="cal-filters" aria-label="Calendars">
      ${store.data.calendars.map((c) => `
        <button class="cal-filter ${c.visible ? 'on' : ''}" data-cal-toggle="${esc(c.id)}" aria-pressed="${!!c.visible}" title="${c.visible ? 'Hide' : 'Show'} ${esc(c.name)}">
          <i class="dot" style="--c: ${colorVar(c.color)}"></i><span>${esc(c.name)}</span>
        </button>`).join('')}
      <button class="btn small" data-manage-calendars>${icon('settings', 14)}Manage</button>
    </div>`;
}

/** Avoid two identically named calendars when reimporting into a new one. */
function uniqueCalendarName(name) {
  const base = String(name || 'Imported calendar').trim() || 'Imported calendar';
  const taken = new Set(store.data.calendars.map((c) => c.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let n = 2;
  while (taken.has(`${base} (${n})`.toLowerCase())) n++;
  return `${base} (${n})`;
}

const leadOptions = (current) => REMINDER_LEADS.map((o) =>
  `<option value="${o.value == null ? '' : o.value}" ${current === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('');

export function openCalendarManager({ onClose }: { onClose?: () => void } = {}) {
  const modal = openModal({
    title: 'Calendars',
    className: 'wide',
    body: '<div data-body></div>',
    footer: `<button class="btn" data-file-export>${icon('download', 16)}Export file</button><button class="btn" data-file-import>${icon('upload', 16)}Import file</button><span class="spacer"></span><button class="btn primary" data-close>Done</button>`,
    onClose: () => { store.commit('calendars'); onClose?.(); },
  });
  const body = (modal.body.querySelector('[data-body]') as HTMLElement);
  const draw = () => {
    const s = store.data.settings;
    const countOf = (id) => store.data.events.filter((e) => e.calendarId === id).length;
    body.innerHTML = `
      <div class="cal-manage">
        ${store.data.calendars.map((c) => `
          <div class="cal-manage-row" data-cal="${esc(c.id)}">
            <div class="cal-manage-top">
              <input type="text" data-name value="${esc(c.name)}" aria-label="Calendar name" placeholder="Calendar name">
              <button class="btn small" data-default ${s.defaultCalendar === c.id ? 'disabled' : ''} title="New events go to the default calendar">${s.defaultCalendar === c.id ? 'Default' : 'Make default'}</button>
              <button class="icon-btn ${c.visible ? 'on' : ''}" data-visible title="${c.visible ? 'Hide from the calendar view' : 'Show in the calendar view'}" aria-label="Toggle visibility">${icon(c.visible ? 'eye' : 'eye-off', 18)}</button>
              <button class="icon-btn ${c.reminders ? 'on' : ''}" data-reminders title="${c.reminders ? 'Event reminders on' : 'Event reminders off'}" aria-label="Toggle reminders">${icon('bell', 18)}</button>
              <button class="icon-btn" data-export-cal title="Export this calendar to a file" aria-label="Export ${esc(c.name)}">${icon('download', 18)}</button>
              <button class="icon-btn" data-delete title="Delete calendar" aria-label="Delete ${esc(c.name)}" ${store.data.calendars.length <= 1 ? 'disabled' : ''}>${icon('trash', 18)}</button>
            </div>
            <div class="cal-manage-bottom">
              <div class="swatches" role="radiogroup" aria-label="Colour for ${esc(c.name)}">
                ${COLORS.map((n) => `<button type="button" class="swatch ${c.color === n ? 'on' : ''}" data-color="${n}" style="--c: var(--c-${n})" role="radio" aria-checked="${c.color === n}" aria-label="${n}"></button>`).join('')}
              </div>
              <label class="field inline">Reminders<select data-lead ${c.reminders ? '' : 'disabled'}> ${leadOptions(c.lead == null ? null : c.lead)}</select></label>
              <span class="muted" style="font-size:12px;margin-left:auto">${countOf(c.id)} event${countOf(c.id) === 1 ? '' : 's'}</span>
            </div>
          </div>`).join('')}
      </div>
      <form class="cal-add" data-add-form>
        <input type="text" data-add-name placeholder="New calendar name" aria-label="New calendar name" maxlength="60">
        <button class="btn primary" type="submit">${icon('plus', 16)}Add calendar</button>
      </form>
      <div class="settings-row" style="margin-top:10px">
        <div>Default event reminder<small>Used by calendars set to “Calendar default”.</small></div>
        <select data-default-lead>${REMINDER_LEADS.filter((o) => o.value !== null).map((o) => `<option value="${o.value}" ${store.data.settings.reminderLead === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
      </div>`;
  };
  draw();

  body.addEventListener('input', (e) => {
    const el = (e.target as HTMLInputElement);
    if (!el.matches('[data-name]')) return;
    const row = (el.closest('[data-cal]') as HTMLElement);
    const cal = calendarOf(row.dataset.cal);
    cal.name = el.value;
    store.touch();
  });
  body.addEventListener('change', (e) => {
    const el = (e.target as HTMLInputElement);
    const row = (el.closest('[data-cal]') as HTMLElement|null);
    const cal = row && calendarOf(row.dataset.cal);
    if (el.matches('[data-name]')) {
      if (cal) { cal.name = el.value.trim() || 'Calendar'; draw(); }
    } else if (el.matches('[data-lead]') && cal) {
      cal.lead = el.value === '' ? null : Number(el.value);
      store.commit('calendars');
    } else if (el.matches('[data-default-lead]')) {
      store.data.settings.reminderLead = Number(el.value);
      store.commit('calendars');
    }
  });
  body.addEventListener('click', async (e) => {
    const target = (e.target as Element);
    const row = (target.closest('[data-cal]') as HTMLElement|null);
    const cal = row && calendarOf(row.dataset.cal);
    const sw = (target.closest('[data-color]') as HTMLElement|null);
    if (sw && cal) {
      cal.color = sw.dataset.color;
      store.commit('calendars');
      draw();
      return;
    }
    if (target.closest('[data-default]') && cal) {
      store.data.settings.defaultCalendar = cal.id;
      store.commit('calendars');
      draw();
      return;
    }
    if (target.closest('[data-visible]') && cal) {
      cal.visible = !cal.visible;
      store.commit('calendars');
      draw();
      return;
    }
    if (target.closest('[data-reminders]') && cal) {
      cal.reminders = !cal.reminders;
      store.commit('calendars');
      draw();
      return;
    }
    if (target.closest('[data-export-cal]') && cal) { openCalendarExport(cal.id); return; }
    if (target.closest('[data-delete]') && cal) {
      const n = store.data.events.filter((ev) => ev.calendarId === cal.id).length;
      const ok = await confirmDialog(n
        ? `“${cal.name}" and its ${n} event${n === 1 ? '' : 's'} will move to the default calendar.`
        : `Delete the “${cal.name}” calendar?`, { title: 'Delete this calendar?' });
      if (ok && deleteCalendar(cal.id)) { toast('Calendar deleted.'); store.commit('calendars'); draw(); }
    }
  });
  body.addEventListener('submit', (e) => {
    const form = (e.target as HTMLElement);
    if (!form.matches('[data-add-form]')) return;
    e.preventDefault();
    const input = (form.querySelector('[data-add-name]') as HTMLInputElement);
    const cal = addCalendar({ name: input.value.trim() || 'New calendar' });
    store.commit('calendars');
    draw();
    (body.querySelector(`[data-cal="${cal.id}"] [data-name]`) as HTMLInputElement|null)?.focus();
  });
  modal.el.addEventListener('click', (e) => {
    const target = (e.target as Element);
    if (target.closest('[data-file-export]')) openCalendarExport();
    else if (target.closest('[data-file-import]')) openCalendarImport({ onClose: draw });
  });
  return modal;
}

/** Export one Meridian calendar as a local .ics or .json file. */
export function openCalendarExport(initialId?: string, { onClose }: { onClose?: () => void } = {}) {
  let fmt = 'ics';
  const modal = openModal({
    title: 'Export calendar',
    className: 'narrow',
    body: `
      <div class="stack">
        <label class="field">Calendar
          <select data-calendar>${store.data.calendars.map((c) =>
            `<option value="${esc(c.id)}" ${c.id === (initialId || store.data.settings.defaultCalendar) ? 'selected' : ''}>${esc(c.name)} (${store.data.events.filter((e) => e.calendarId === c.id).length} events)</option>`).join('')}
          </select>
        </label>
        <div class="field">Format
          <div class="seg" data-format>
            <button type="button" data-fmt="ics" class="on">iCalendar (.ics)</button>
            <button type="button" data-fmt="json">Meridian (.json)</button>
          </div>
        </div>
        <p class="muted" data-note style="font-size:13px">For Google Calendar, Apple, Outlook and other apps. Everything stays on this device.</p>
      </div>`,
    footer: '<span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-save>Export</button>',
    onClose,
  });
  const select = (modal.body.querySelector('[data-calendar]') as HTMLSelectElement);
  const note = (modal.body.querySelector('[data-note]') as HTMLElement);
  const sync = () => {
    note.textContent = fmt === 'ics'
      ? 'Standard .ics for other calendar apps. Reimporting it back into Meridian keeps repeats, colours and reminders.'
      : 'Exact Meridian calendar backup: name, colour, visibility, reminder rules and every event.';
  };
  sync();
  modal.body.addEventListener('click', (e) => {
    const btn = ((e.target as Element).closest('[data-fmt]') as HTMLElement|null);
    if (!btn) return;
    fmt = btn.dataset.fmt;
    modal.body.querySelectorAll('[data-fmt]').forEach((b) => b.classList.toggle('on', b === btn));
    sync();
  });
  modal.el.querySelector('[data-save]')?.addEventListener('click', async () => {
    const cal = calendarOf(select.value);
    const events = store.data.events.filter((e) => e.calendarId === cal.id);
    const text = fmt === 'ics'
      ? calendarToIcs(cal, events, { defaultLead: store.data.settings.reminderLead })
      : calendarToJson(cal, events);
    const slug = cal.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'calendar';
    const filename = `meridian-${slug}-${today()}.${fmt}`;
    const how = await saveCalendarFile(filename, text, fmt === 'ics' ? 'text/calendar' : 'application/json');
    if (how === 'copied') toast('Sharing was not possible, so the calendar was copied. Paste it somewhere safe.', { ms: 9000 });
    else if (how === 'failed') toast('The calendar file could not be saved on this device.');
    else toast(`Exported ${events.length} event${events.length === 1 ? '' : 's'} from “${cal.name}”.`);
    modal.close();
  });
  return modal;
}

/** Import a local .ics or Meridian calendar .json file, asking where it should go. */
export async function openCalendarImport({ onClose }: { onClose?: () => void } = {}) {
  const file = await pickCalendarFile();
  if (!file) return;
  let parsed;
  let kind;
  if (/BEGIN:VCALENDAR/i.test(file.text.slice(0, 8000))) {
    parsed = icsToCalendar(file.text);
    kind = 'ics';
  } else {
    let data;
    try { data = JSON.parse(file.text); } catch { toast('That file is not an .ics or Meridian calendar export.'); return; }
    if (data?.app === 'meridian') { toast('That is a full Meridian backup. Use Settings → Restore instead.'); return; }
    try { parsed = jsonToCalendar(file.text); } catch (e: any) { toast(e.message); return; }
    kind = 'json';
  }
  if (!parsed.events.length) { toast('No events were found in that file.'); return; }
  const sourceName = kind === 'json' ? parsed.calendar.name : parsed.name;
  const modal = openModal({
    title: 'Import calendar',
    className: 'narrow',
    body: `
      <div class="stack">
        <p style="margin:0">Found <b>${parsed.events.length} event${parsed.events.length === 1 ? '' : 's'}</b> in <b>${esc(sourceName)}</b> (${kind === 'ics' ? 'iCalendar' : 'Meridian calendar'}).</p>
        <label class="field">Import into
          <select data-target>
            <option value="">New calendar “${esc(sourceName)}”</option>
            ${store.data.calendars.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${store.data.events.filter((e) => e.calendarId === c.id).length} events)</option>`).join('')}
          </select>
        </label>
        ${kind === 'json' ? '<label class="row" style="gap:8px"><input type="checkbox" data-replace style="width:18px;height:18px;accent-color:var(--accent)"> Replace that calendar’s existing events</label>' : ''}
        <p class="muted" style="font-size:13px">Events are matched by their id, so importing the same file twice does not create duplicates. Nothing leaves this device.</p>
      </div>`,
    footer: '<span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-save>Import</button>',
    onClose,
  });
  modal.el.querySelector('[data-save]')?.addEventListener('click', () => {
    const target = (modal.body.querySelector('[data-target]') as HTMLSelectElement).value;
    const replace = !!(modal.body.querySelector('[data-replace]') as HTMLInputElement|null)?.checked;
    let calId = target;
    if (!calId) {
      const cal = addCalendar({ ...(kind === 'json' ? parsed.calendar : {}), name: uniqueCalendarName(sourceName) });
      calId = cal.id;
    }
    const r = importIntoCalendar(calId, parsed.events, store.data.events, { replace });
    store.commit('calendars');
    toast(`Imported into “${calendarOf(calId).name}”: ${r.added} added, ${r.updated} updated${r.removed ? `, ${r.removed} removed` : ''}.`);
    modal.close();
  });
  return modal;
}
