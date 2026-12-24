// Copy events and open tasks into calendars on the phone (Android app only).
//
// Which rows go in, and what each export adds, changes and removes, is worked out in
// core/calexport.js. Every Meridian calendar (and Tasks) can be connected to its own
// phone calendar, so work events can go to a Work Google calendar and personal ones
// to a different one. The native CalendarExport plugin
// (android/app/src/main/java/io/github/friendlyuser/meridian/CalendarExportPlugin.java)
// lists the phone's calendars, writes the rows through Android's Calendar Provider,
// and can also read upcoming entries for system calendar notifications.
// If a chosen calendar belongs to a Google account, Android's own sync takes the
// events to Google Calendar; the app itself still contacts nothing. Nothing here
// runs in a browser tab, and the plugin is only looked up inside the app.

import { isNative } from './Device.ts';
import { store } from '../core/store.ts';
import { calendarOf } from '../core/model.ts';
import { exportRowsFor, planExport } from '../core/calexport.ts';

/**
 * @typedef {{ id: number, name: string, account: string, accountType: string, color: string, primary: boolean, visible: boolean }} PhoneCalendar
 * @typedef {{ added: number, changed: number, removed: number, skipped: number }} Applied
 * @typedef {{ key: string, label: string, phoneCal: PhoneCalendar, rows: import('../core/calexport.ts').CalendarRow[] }} Mapping
 */

/** @type {any} */
let plugin = null;
/**
 * The native plugin, inside an object. A Capacitor plugin answers to any property
 * name, `then` included, so a promise must never resolve to the plugin itself:
 * awaiting it would wait forever.
 */
async function loaded() {
  if (!plugin) {
    const { registerPlugin } = await import('@capacitor/core');
    plugin = registerPlugin('CalendarExport');
  }
  return { p: plugin };
}

/** Only the Android app can read or write the phone's calendar. */
export const canExportToCalendar = () => isNative();

/** Ask for calendar access the first time it is needed. Returns whether it is granted. */
export async function calendarAccess() {
  const { p } = await loaded();
  let status = await p.checkPermissions();
  if (status.calendar !== 'granted') status = await p.requestPermissions();
  return status.calendar === 'granted';
}

/** The phone's calendars Meridian may add to: Google ones first, each account's own calendar first. */
export async function phoneCalendars() {
  /** @type {PhoneCalendar[]} */
  const calendars = (await (await loaded()).p.calendars()).calendars || [];
  const rank = (c) => (c.accountType === 'com.google' ? 0 : 1);
  return calendars.sort((a, b) => rank(a) - rank(b)
    || String(a.account).localeCompare(String(b.account))
    || Number(b.primary) - Number(a.primary)
    || String(a.name).localeCompare(String(b.name)));
}

/**
 * Find a remembered phone calendar in the ones on this device. Ids are matched by
 * name and account as well, because a backup restored on another phone carries ids
 * that mean something else there.
 * @param {PhoneCalendar[]} calendars
 * @param {any} saved
 */
export function findPhoneCalendar(calendars, saved) {
  if (!saved) return null;
  return calendars.find((c) => c.id === saved.id && c.name === saved.name && c.account === saved.account) || null;
}

/** The phone calendar last exported to for one Meridian calendar (or 'tasks'). */
export function savedCalendar(calendars, key = 'personal') {
  return findPhoneCalendar(calendars, store.data.settings.calendarExports?.[key] || (key === 'personal' ? store.data.settings.calendarExport : null));
}

/** The label for a mapping key: 'tasks' or the name of a Meridian calendar. */
export const mappingLabel = (key) => key === 'tasks' ? 'Tasks' : calendarOf(key).name;

const CHUNK = 100; // operations per call, well inside Android's limit for one transaction
const chunks = (items, n) => Array.from({ length: Math.ceil(items.length / n) }, (_, i) => items.slice(i * n, i * n + n));

/** Make the phone calendar's Meridian rows match `rows`. @returns {Promise<Applied>} */
async function bringInLine(calendar, rows) {
  const { p } = await loaded();
  const { events } = await p.exported({ calendarId: calendar.id });
  const plan = planExport(rows, events || []);
  const steps = [
    ...chunks(plan.remove, CHUNK).map((remove) => ({ remove })),
    ...chunks(plan.change, CHUNK).map((change) => ({ change })),
    ...chunks(plan.add, CHUNK).map((add) => ({ add })),
  ];
  const done = { added: 0, changed: 0, removed: 0, skipped: 0 };
  for (const step of steps) {
    const r = await p.apply({ calendarId: calendar.id, add: [], change: [], remove: [], ...step });
    for (const k of Object.keys(done)) done[k] += Number(r?.[k]) || 0;
  }
  return done;
}

/** The mappings that still point at a calendar on this phone. Forgets stale ones. */
export function activeMappings(calendars) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  /** @type {Mapping[]} */
  const out = [];
  let stale = false;
  for (const key of Object.keys(store.data.settings.calendarExports || {})) {
    const saved = store.data.settings.calendarExports[key];
    const phoneCal = findPhoneCalendar(calendars, saved);
    if (!phoneCal) { delete store.data.settings.calendarExports[key]; stale = true; continue; }
    if (!store.data.calendars.some((c) => c.id === key) && key !== 'tasks') { delete store.data.settings.calendarExports[key]; stale = true; continue; }
    out.push({ key, label: mappingLabel(key), phoneCal, rows: exportRowsFor(store.data, key, { timeZone }) });
  }
  if (stale) store.touch();
  return out;
}

/** Bring every connected phone calendar up to date. @returns {Promise<Applied & {count: number}>} */
export async function exportToCalendars() {
  const calendars = await phoneCalendars();
  const mappings = activeMappings(calendars);
  const total = { added: 0, changed: 0, removed: 0, skipped: 0, count: 0 };
  for (const m of mappings) {
    const r = await bringInLine(m.phoneCal, m.rows);
    for (const k of Object.keys(total)) total[k] += Number(r[k]) || 0;
    store.data.settings.calendarExports[m.key] = {
      id: m.phoneCal.id, name: m.phoneCal.name, account: m.phoneCal.account, at: Date.now(), count: m.rows.length,
    };
  }
  store.commit('settings');
  return total;
}

/**
 * Connect one Meridian calendar (or 'tasks') to a phone calendar and export it.
 * If it was connected elsewhere, that mapping's rows are taken out of the old calendar first.
 * @param {string} key
 * @param {PhoneCalendar} calendar
 */
export async function exportToCalendar(calendar, key = 'personal') {
  const exports = store.data.settings.calendarExports;
  const before = exports[key];
  let moved = 0;
  if (before && before.id !== calendar.id) {
    const oldRows = exportRowsFor(store.data, key, { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' });
    const oldPhone = findPhoneCalendar(await phoneCalendars(), before);
    if (oldPhone) moved = (await bringInLine(oldPhone, [])).removed;
    // Other mappings on the old phone calendar still need their rows intact.
    if (oldPhone) {
      const keep = activeMappings(await phoneCalendars()).filter((m) => m.key !== key && m.phoneCal.id === oldPhone.id);
      for (const m of keep) await bringInLine(oldPhone, m.rows);
    }
  }
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const rows = exportRowsFor(store.data, key, { timeZone });
  const result = await bringInLine(calendar, rows);
  exports[key] = { id: calendar.id, name: calendar.name, account: calendar.account, at: Date.now(), count: rows.length };
  store.commit('settings');
  return { ...result, count: rows.length, moved };
}

/**
 * Disconnect one Meridian calendar (or 'tasks') from its phone calendar, removing
 * only the rows that belonged to it. Nothing else in that calendar is touched.
 * @param {string} key
 */
export async function disconnectCalendar(key) {
  const exports = store.data.settings.calendarExports;
  const saved = exports[key];
  if (saved) {
    const phoneCal = findPhoneCalendar(await phoneCalendars(), saved);
    if (phoneCal) {
      const rest = activeMappings(await phoneCalendars()).filter((m) => m.key !== key && m.phoneCal.id === phoneCal.id);
      await bringInLine(phoneCal, rest.flatMap((m) => m.rows));
    }
  }
  delete exports[key];
  store.commit('settings');
}

/**
 * Take everything Meridian added back out of a phone calendar. Nothing else in it is touched.
 * @param {PhoneCalendar} calendar
 * @param {{ forget?: boolean }} [options] also stop remembering exports to this calendar
 */
export async function removeFromCalendar(calendar, { forget = true } = {}) {
  const result = await bringInLine(calendar, []);
  if (forget) {
    const exports = store.data.settings.calendarExports;
    for (const [key, saved] of Object.entries(exports)) if (saved?.id === calendar.id) delete exports[key];
    store.data.settings.calendarExport = null;
    store.commit('settings');
  }
  return result;
}

/**
 * Upcoming events on the phone's own calendars, for opt-in system notifications.
 * Meridian's own exported rows are excluded by the native side, so this only picks
 * up events the person made in the phone's calendar app.
 * @param {number} [days]
 * @param {number[]} [calendarIds]
 */
export async function systemCalendarEvents(days = 1, calendarIds = []) {
  if (!canExportToCalendar()) return [];
  try {
    const { p } = await loaded();
    const { events } = await p.upcoming({ days, calendarIds });
    return events || [];
  } catch (e: any) {
    console.warn(`System calendar: ${e?.message || e}`);
    return [];
  }
}
