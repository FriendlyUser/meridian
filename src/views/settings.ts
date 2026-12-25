// Settings: appearance, calendars, reminders, the phone calendars (Android), and
// the data itself (back up, restore, erase).

import { store } from '../core/store.ts';
import { esc, today, download, ago } from '../core/util.ts';
import { seed } from '../core/seed.ts';
import { calendarOf } from '../core/model.ts';
import { isNative } from '../platform/Device.ts';
import { shareFile } from '../platform/Native.ts';
import { openRepository } from '../platform/RepositoryLink.ts';
import { setReminders, remindersNote } from '../platform/Reminders.ts';
import {
  canExportToCalendar, calendarAccess, phoneCalendars, savedCalendar,
  mappingLabel, activeMappings, exportToCalendars, exportToCalendar, disconnectCalendar, removeFromCalendar,
} from '../platform/CalendarExport.ts';
import { icon } from '../ui/icons.ts';
import { openCalendarManager, openCalendarExport, openCalendarImport } from '../ui/calendars.ts';
import { openModal, toast, confirmDialog } from '../ui/overlay.ts';

const dark = () => window.matchMedia?.('(prefers-color-scheme: dark)');

/** Put the chosen theme on the page (and on the browser's own chrome). */
export function applyTheme() {
  const { theme } = store.data.settings;
  const resolved = theme === 'system' ? (dark()?.matches ? 'dark' : 'light') : theme;
  document.documentElement.dataset.theme = resolved;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#141310' : '#f4f1ea');
}

export function initTheme() {
  applyTheme();
  dark()?.addEventListener?.('change', applyTheme);
}

export function toggleTheme() {
  store.data.settings.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme();
  store.commit('settings');
}

const MAX_BACKUP_BYTES = 10 * 1024 * 1024;

function noteBackupMade(): void {
  (store.data.settings as typeof store.data.settings & { lastBackup?: number | null }).lastBackup = Date.now();
  store.touch();
}

async function exportBackup() {
  const name = `meridian-backup-${today()}.json`;
  const text = store.export();
  if (isNative()) {
    const how = await shareFile(name, text);
    if (how === 'shared') { noteBackupMade(); toast(`Shared ${name} · keep it somewhere safe.`); }
    else if (how === 'cancelled') toast('Backup cancelled: nothing was saved or shared.');
    else toast('The backup could not be shared from this device.');
    return;
  }
  if (download(name, text)) { noteBackupMade(); toast(`Saved ${name}`); }
  else toast('The backup could not be saved on this device.');
}

function importBackup(onDone) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  let settled = false;
  const done = () => { if (!settled) { settled = true; input.remove(); } };
  input.addEventListener('cancel', done);
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    done();
    if (!file) return;
    if (file.size > MAX_BACKUP_BYTES) {
      toast('That file is too large (maximum 10 MB).');
      return;
    }
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      toast('That file could not be read as a backup.');
      return;
    }
    let exported: string | null = null;
    if (data?.exported) {
      const d = new Date(data.exported);
      exported = Number.isFinite(d.getTime()) ? d.toLocaleString() : String(data.exported).slice(0, 60);
    }
    const origin = data?.app === 'meridian'
      ? `Meridian backup${exported ? ` exported ${exported}` : ''}`
      : `Meridian workspace${data?.version != null ? ` (version ${data.version})` : ''}${exported ? ` exported ${exported}` : ''}`;
    const count = (k) => (Array.isArray(data?.[k]) ? data[k].length : 0);
    const ok = await confirmDialog(
      `${origin}. It holds ${count('tasks')} tasks, ${count('notes')} notes, ${count('events')} events, ${count('calendars')} calendars and ${count('habits')} habits. It will replace everything on this device.`,
      { title: 'Restore this backup?', ok: 'Replace everything', danger: true },
    );
    if (!ok) return;
    try {
      store.replace(data);
      applyTheme();
      toast('Backup restored.');
      onDone();
    } catch (e: any) {
      toast(e.message || 'That file is not a Meridian backup.');
    }
  });
  input.click();
}

// ---- Phone calendars (Android app only) ----------------------------------------

let calendarBusy = false;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Where an export goes, in words: Google calendars sync on, local ones stay put. */
function calendarAccount(c) {
  if (c.accountType === 'com.google') return c.name === c.account ? 'Syncs to Google Calendar' : `${c.account} · syncs to Google Calendar`;
  if (c.accountType === 'LOCAL') return 'On this phone only';
  return c.account || '';
}

/** Calendar access and the calendars there are, or null once the reason has been told. */
async function calendarsOrSay() {
  if (!(await calendarAccess())) {
    toast('Calendar access is switched off for Meridian in the system settings.');
    return null;
  }
  const list = await phoneCalendars();
  if (!list.length) {
    toast('There is no calendar on this phone that Meridian can add to. Add a Google account in the phone’s settings first.');
    return null;
  }
  return list;
}

/** @returns {Promise<import('../platform/CalendarExport.ts').PhoneCalendar|null>} */
function pickCalendar(list, current) {
  return new Promise((resolve) => {
    let answer = null;
    const modal = openModal({
      title: 'Export to which calendar?',
      className: 'narrow',
      body: `
        <p class="muted" style="margin-top:0;font-size:14px">Meridian adds the events of this calendar (and open tasks with a day for “Tasks”) and keeps them up to date each time you export. Nothing else in it is changed.</p>
        <div class="cal-picks" role="list">${list.map((c, i) => `
          <button class="cal-pick ${current?.id === c.id ? 'on' : ''}" data-pick="${i}" role="listitem">
            <i class="dot" style="--c: ${esc(c.color)}"></i>
            <span>${esc(c.name)}<small>${esc(calendarAccount(c))}</small></span>
            ${current?.id === c.id ? `<i class="tick">${icon('check', 16)}</i>` : ''}
          </button>`).join('')}
        </div>`,
      footer: '<span class="spacer"></span><button class="btn" data-close>Cancel</button>',
      onClose: () => resolve(answer),
    });
    modal.body.addEventListener('click', (e) => {
      const btn = ((e.target as Element).closest('[data-pick]') as HTMLElement|null);
      if (!btn) return;
      answer = list[Number(btn.dataset.pick)];
      modal.close();
    });
  });
}

/** Choose which phone calendars raise system notifications. */
function pickSystemCalendars(list, onClose) {
  const chosen = new Set(store.data.settings.systemCalendars || []);
  const modal = openModal({
    title: 'Phone calendars to watch',
    className: 'narrow',
    body: `
      <p class="muted" style="margin-top:0;font-size:14px">None selected means every writable calendar on this phone. Events Meridian exported itself are skipped so you are not reminded twice.</p>
      <div class="cal-picks">${list.map((c, i) => `
        <button class="cal-pick" data-sys="${i}" role="checkbox" aria-checked="${chosen.has(c.id)}">
          <i class="tick">${chosen.has(c.id) ? icon('check', 16) : ''}</i>
          <span>${esc(c.name)}<small>${esc(calendarAccount(c))}</small></span>
        </button>`).join('')}
      </div>`,
    footer: '<button class="btn" data-clear>Clear (all)</button><span class="spacer"></span><button class="btn primary" data-close>Done</button>',
    onClose: () => {
      store.data.settings.systemCalendars = [...chosen];
      store.commit('settings');
      onClose?.();
    },
  });
  modal.body.addEventListener('click', (e) => {
    const btn = ((e.target as Element).closest('[data-sys]') as HTMLElement|null);
    if (!btn) return;
    const cal = list[Number(btn.dataset.sys)];
    if (chosen.has(cal.id)) chosen.delete(cal.id); else chosen.add(cal.id);
    btn.setAttribute('aria-checked', String(chosen.has(cal.id)));
    (btn.querySelector('.tick') as HTMLElement).innerHTML = chosen.has(cal.id) ? icon('check', 16) : '';
  });
  modal.el.querySelector('[data-clear]')?.addEventListener('click', () => {
    chosen.clear();
    modal.body.querySelectorAll('[data-sys]').forEach((b) => {
      b.setAttribute('aria-checked', 'false');
      (b.querySelector('.tick') as HTMLElement).innerHTML = '';
    });
  });
}

/** Export one Meridian calendar (or Tasks), choosing a phone calendar if needed. */
async function calendarExport(key, choose) {
  const list = await calendarsOrSay();
  if (!list) return;
  const before = savedCalendar(list, key);
  const target = choose || !before ? await pickCalendar(list, before) : before;
  if (!target) return;
  const r = await exportToCalendar(target, key);
  const changes = r.added + r.changed + r.removed;
  const name = mappingLabel(key);
  if (r.moved) toast(`Moved “${name}” from “${before.name}” to “${target.name}”.`);
  else if (!changes) toast(`“${target.name}” is up to date for “${name}” (${plural(r.count, 'item')}).`);
  else toast(`Exported “${name}” to “${target.name}”: ${[r.added && `${r.added} added`, r.changed && `${r.changed} updated`, r.removed && `${r.removed} removed`].filter(Boolean).join(', ')}.`);
}

async function calendarExportAll() {
  const list = await calendarsOrSay();
  if (!list) return;
  const mappings = activeMappings(list);
  if (!mappings.length) { toast('Connect a calendar to a phone calendar first.'); return; }
  const r = await exportToCalendars();
  const changes = r.added + r.changed + r.removed;
  if (!changes) toast(`All ${plural(mappings.length, 'calendar')} are up to date (${plural(r.count, 'item')}).`);
  else toast(`Exported ${plural(mappings.length, 'calendar')}: ${[r.added && `${r.added} added`, r.changed && `${r.changed} updated`, r.removed && `${r.removed} removed`].filter(Boolean).join(', ')}.`);
}

async function calendarRemoveAll() {
  const list = await calendarsOrSay();
  if (!list) return;
  const mappings = activeMappings(list);
  if (!mappings.length) {
    store.data.settings.calendarExports = {};
    store.data.settings.calendarExport = null;
    store.commit('settings');
    return;
  }
  const ok = await confirmDialog('Takes everything Meridian added back out of the connected phone calendars. Nothing else in them is touched, and nothing in Meridian changes.', { title: 'Remove all from the phone calendars?', ok: 'Remove' });
  if (!ok) return;
  let removed = 0;
  for (const cal of new Map(mappings.map((m) => [m.phoneCal.id, m.phoneCal])).values()) {
    removed += (await removeFromCalendar(cal)).removed;
  }
  toast(`Removed ${plural(removed, 'item')} from the phone calendars.`);
}

/** Run one calendar step at a time, telling the person if it fails. */
async function calendarStep(step, redraw) {
  if (calendarBusy) return;
  calendarBusy = true;
  redraw();
  try {
    await step();
  } catch (e: any) {
    console.warn(`Calendar: ${e?.message || e}`);
    toast(`The calendar could not be updated: ${e?.message || e}`);
  } finally {
    calendarBusy = false;
    redraw();
  }
}

/** Dedicated, explicit confirmation before erasing the whole workspace. */
function openEraseDialog(onErased: () => void) {
  const s = store.data.settings as typeof store.data.settings & { lastBackup?: number | null };
  const backupStatus = (): string => s.lastBackup
    ? `Last backed up ${ago(s.lastBackup)} (${new Date(s.lastBackup).toLocaleString()}).`
    : 'No backup has been made yet.';
  let acknowledged = false;
  const modal = openModal({
    title: 'Erase everything on this device?',
    body: `
      <p style="margin-top:0"><strong>This cannot be undone.</strong> <span data-backup-status>${esc(backupStatus())}</span></p>
      <p>Erase everything deletes:</p>
      <ul style="margin-top:0;padding-left:22px">
        <li>Tasks and lists</li>
        <li>Notes, including locked notes</li>
        <li>Calendars and events</li>
        <li>Habits and habit history</li>
        <li>Focus history</li>
        <li>Settings</li>
        <li>Any saved phone-calendar mappings</li>
      </ul>
      <p class="muted" style="font-size:13px">Copies already added to phone calendars are not removed from those calendars — only Meridian's saved mappings to them are cleared. <em>Add samples</em> does something different: it only adds a few example tasks, notes and habits.</p>
      <p><button class="btn" data-backup-first>${icon('download', 18)}Back up first</button></p>
      <label style="display:flex;gap:10px;align-items:flex-start;cursor:pointer">
        <input type="checkbox" data-erase-ack style="margin-top:3px">
        <span>I have a backup / understand this cannot be undone</span>
      </label>`,
    footer: '<span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn danger" data-erase-yes disabled>Erase everything</button>',
  });
  const status = modal.body.querySelector('[data-backup-status]') as HTMLElement;
  const ack = modal.body.querySelector('[data-erase-ack]') as HTMLInputElement;
  const yes = modal.el.querySelector('[data-erase-yes]') as HTMLButtonElement;
  (modal.body.querySelector('[data-backup-first]') as HTMLElement).addEventListener('click', async () => {
    await exportBackup();
    status.textContent = backupStatus();
  });
  ack.addEventListener('change', () => {
    acknowledged = ack.checked;
    yes.disabled = !acknowledged;
  });
  yes.addEventListener('click', () => {
    if (!acknowledged) return;
    store.reset();
    applyTheme();
    toast('Everything was erased.');
    modal.close();
    onErased();
  });
  return modal;
}

const seg = (key, options, current) => `
  <div class="seg" data-setting="${key}">${options.map(([value, label]) => `<button data-value="${esc(value)}" class="${String(current) === String(value) ? 'on' : ''}">${label}</button>`).join('')}</div>`;

export function openSettings() {
  const modal = openModal({ title: 'Settings', body: '<div data-body></div>', footer: '<span class="muted" style="font-size:13px">Meridian 1.1.1 · no account, no server</span><span class="spacer"></span><button class="btn primary" data-close>Done</button>' });
  const body = (modal.body.querySelector('[data-body]') as HTMLElement);
  const draw = () => {
    const s = store.data.settings as typeof store.data.settings & { lastBackup?: number | null };
    const kb = Math.max(1, Math.round(store.size() / 1024));
    const backupNote = s.lastBackup ? ` Last backed up ${ago(s.lastBackup)}.` : ' No backup made yet.';
    const keys = [...store.data.calendars.map((c) => c.id), 'tasks'];
    const shown = canExportToCalendar() ? `
      <div class="settings-row">
        <div>Phone calendars<small>Connect each Meridian calendar to its own calendar on the phone. Choose a Google calendar and Android syncs it; the app makes no network request.</small></div>
        <button class="btn" data-cal-export-all ${calendarBusy ? 'disabled' : ''}>${icon('calendar', 18)}Export all</button>
        <button class="btn" data-cal-remove-all ${calendarBusy ? 'disabled' : ''}>Remove all</button>
      </div>
      <div class="cal-map-list">
        ${keys.map((key) => {
          const saved = s.calendarExports?.[key];
          const where = saved ? `${saved.name}${saved.account && saved.account !== saved.name ? ` (${saved.account})` : ''}` : 'Not connected';
          return `<div class="cal-map-row">
            <i class="dot" style="--c: ${key === 'tasks' ? 'var(--accent)' : `var(--c-${calendarOf(key).color})`}"></i>
            <span>${esc(mappingLabel(key))}<small>${esc(where)}${saved ? ` · last exported ${ago(saved.at)}` : ''}</small></span>
            <button class="btn small" data-cal-connect="${esc(key)}" ${calendarBusy ? 'disabled' : ''}>${saved ? 'Change' : 'Connect'}</button>
            ${saved ? `<button class="icon-btn" data-cal-disconnect="${esc(key)}" title="Disconnect" aria-label="Disconnect ${esc(mappingLabel(key))}" ${calendarBusy ? 'disabled' : ''}>${icon('x', 16)}</button>` : ''}
          </div>`;
        }).join('')}
      </div>
      <div class="settings-row">
        <div>Phone calendar notifications<small>${s.systemNotifications ? 'A notification for events from the phone’s own calendars, before they start. Meridian’s own exported events are skipped.' : 'Optional: also notify about events you made in the phone’s calendar app.'}</small></div>
        <button class="btn ${s.systemNotifications ? 'primary' : ''}" data-sys-on ${calendarBusy ? 'disabled' : ''}>${icon('bell', 18)}${s.systemNotifications ? 'On' : 'Turn on'}</button>
        ${s.systemNotifications ? `
          <select data-sys-lead aria-label="Phone calendar reminder time">
            ${[0, 5, 10, 15, 30, 60].map((m) => `<option value="${m}" ${s.systemNotificationLead === m ? 'selected' : ''}>Before: ${m ? `${m} min` : 'at start'}</option>`).join('')}
          </select>
          <button class="btn small" data-sys-pick ${calendarBusy ? 'disabled' : ''}>Calendars</button>` : ''}
      </div>` : '';
    body.innerHTML = `
      <div class="settings-row"><div>Theme</div>${seg('theme', [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']], s.theme)}</div>
      <div class="settings-row"><div>Week starts on</div>${seg('weekStart', [[0, 'Sunday'], [1, 'Monday']], s.weekStart)}</div>
      <div class="settings-row"><div>Clock</div>${seg('hour12', [[true, '12-hour'], [false, '24-hour']], s.hour12)}</div>
      <div class="settings-row">
        <div>Calendars<small>${store.data.calendars.length} calendar${store.data.calendars.length === 1 ? '' : 's'}; new events go to “${esc(calendarOf(s.defaultCalendar).name)}”. Colours, visibility and reminders per calendar.</small></div>
        <button class="btn" data-manage-calendars>${icon('calendar', 18)}Manage</button>
        <button class="btn" data-file-export>${icon('download', 18)}Export</button>
        <button class="btn" data-file-import>${icon('upload', 18)}Import</button>
      </div>
      <div class="settings-row">
        <div>Reminders<small>${esc(remindersNote())}</small></div>
        <button class="btn ${s.reminders ? 'primary' : ''}" data-reminders aria-pressed="${!!s.reminders}">${icon('bell', 18)}${s.reminders ? 'On' : 'Turn on'}</button>
      </div>
      ${shown}
      <div class="settings-row">
        <div>Your data<small>Stored only on this device (about ${kb.toLocaleString()} KB).${esc(backupNote)} Keep a backup: clearing the browser's or the app's storage erases it.</small></div>
        <button class="btn" data-export>${icon('download', 18)}Back up</button>
        <button class="btn" data-import>${icon('upload', 18)}Restore</button>
      </div>
      <div class="settings-row">
        <div>About Meridian<small>Open source under the MIT license. Runs 100% offline.<br><code style="user-select:all">github.com/FriendlyUser/meridian</code></small></div>
        <button class="btn" data-about>Open repository</button>
      </div>
      <div class="settings-row">
        <div>Sample content<small>Adds a few example tasks, notes and habits. Does not delete anything.</small></div>
        <button class="btn" data-sample>Add samples</button>
      </div>
      <div class="settings-row">
        <div>Erase everything<small>Deletes all your data from this device. Back up first — this cannot be undone.</small></div>
        <button class="btn danger" data-erase>${icon('trash', 18)}Erase everything</button>
      </div>`;
  };
  draw();
  body.addEventListener('click', async (e) => {
    const target = (e.target as Element);
    const pick = (name) => (target.closest(`[data-${name}]`) as HTMLElement|null);
    const s = store.data.settings;
    const value = pick('value');
    if (value) {
      const key = (value.closest('[data-setting]') as HTMLElement).dataset.setting;
      const raw = value.dataset.value;
      s[key] = key === 'weekStart' ? Number(raw) : key === 'hour12' ? raw === 'true' : raw;
      applyTheme();
      store.commit('settings');
      draw();
    } else if (pick('manage-calendars')) {
      openCalendarManager({ onClose: draw });
    } else if (pick('file-export')) {
      openCalendarExport();
    } else if (pick('file-import')) {
      openCalendarImport({ onClose: draw });
    } else if (pick('reminders')) {
      await setReminders(!s.reminders);
      draw();
    } else if (pick('cal-export-all')) {
      calendarStep(calendarExportAll, draw);
    } else if (pick('cal-remove-all')) {
      calendarStep(calendarRemoveAll, draw);
    } else if (pick('cal-connect')) {
      const key = pick('cal-connect').dataset.calConnect;
      calendarStep(() => calendarExport(key, true), draw);
    } else if (pick('cal-disconnect')) {
      const key = pick('cal-disconnect').dataset.calDisconnect;
      calendarStep(async () => { await disconnectCalendar(key); toast(`Disconnected “${mappingLabel(key)}”.`); }, draw);
    } else if (pick('sys-on')) {
      calendarStep(async () => {
        if (!s.systemNotifications && !(await calendarAccess())) {
          toast('Calendar access is switched off for Meridian in the system settings.');
          return;
        }
        s.systemNotifications = !s.systemNotifications;
        store.commit('settings');
      }, draw);
    } else if (pick('sys-pick')) {
      calendarStep(async () => {
        const list = await calendarsOrSay();
        if (!list) return;
        pickSystemCalendars(list, draw);
      }, draw);
    } else if (pick('export')) {
      exportBackup();
    } else if (pick('import')) {
      importBackup(draw);
    } else if (pick('sample')) {
      seed();
      store.commit('settings');
      toast('Sample content added.');
      draw();
    } else if (pick('about')) {
      await openRepository();
    } else if (pick('erase')) {
      openEraseDialog(draw);
    }
  });
  body.addEventListener('change', (e) => {
    const el = (e.target as HTMLInputElement);
    if (!el.matches('[data-sys-lead]')) return;
    store.data.settings.systemNotificationLead = Number(el.value);
    store.commit('settings');
  });
  return modal;
}
