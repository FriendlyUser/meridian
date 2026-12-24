// Everything the app knows lives in one object, kept in this device's localStorage.
// There is no server: nothing here is ever sent anywhere.
//
// Views change `store.data` directly and then call `store.commit(source)`, which
// schedules a save and tells listeners who made the change (so a view does not
// redraw itself in the middle of its own edit).

import { debounce, COLORS } from './util.ts';
import type { Workspace, PhoneCalRef } from './types.ts';

const KEY = 'meridian.v1';

const prefers12h = (): boolean => {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 !== false;
  } catch {
    return true;
  }
};

function isPlain(v: any): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** A new, empty workspace. */
export function blank(): Workspace {
  return {
    version: 1,
    settings: {
      theme: 'system', // 'system' | 'light' | 'dark'
      weekStart: 0, // 0 Sunday, 1 Monday
      hour12: prefers12h(),
      reminders: false,
      defaultCalendar: 'personal', // where new events and orphaned events go
      reminderLead: 10, // minutes before an event, when neither its calendar nor itself says otherwise
      systemNotifications: false, // Android: also notify about upcoming phone-calendar events
      systemNotificationLead: 10,
      systemCalendars: [], // phone calendar ids to watch; empty means every writable one
      focus: { work: 25, short: 5, long: 15, every: 4, sound: true, auto: false },
      vault: null, // {salt, check}: set once a passcode locks a note
      calendarExport: null, // legacy single export, migrated to calendarExports on load
      calendarExports: {}, // { [meridian calendar id | 'tasks']: {id, name, account, at, count} } of phone calendars
    },
    profile: { xp: 0 },
    lists: [{ id: 'inbox', name: 'Inbox', color: 'blue' }],
    // {id, name, color, visible, reminders, lead}: a Meridian calendar events belong to
    calendars: [{ id: 'personal', name: 'Personal', color: 'blue', visible: true, reminders: true, lead: null }],
    tasks: [],
    events: [],
    notes: [],
    habits: [],
    sessions: [],
    ui: {},
    seeded: false,
  };
}

const COLLECTIONS = ['lists', 'calendars', 'tasks', 'events', 'notes', 'habits', 'sessions'] as const;

/** Fill in anything a saved or imported workspace lacks, without trusting its shape. */
export function normalize(raw: any): Workspace {
  const base = blank();
  if (!isPlain(raw)) return base;
  const data: Workspace = { ...base };
  for (const key of Object.keys(base) as Array<keyof Workspace>) {
    if (raw[key] !== undefined) (data as any)[key] = raw[key];
  }
  data.settings = { ...base.settings, ...(isPlain(raw.settings) ? raw.settings : {}) };
  data.settings.focus = { ...base.settings.focus, ...(isPlain(raw.settings?.focus) ? raw.settings.focus : {}) };
  data.profile = { xp: Math.max(0, Number(raw.profile?.xp) || 0) };
  for (const key of COLLECTIONS) {
    if (!Array.isArray((data as any)[key])) (data as any)[key] = (base as any)[key];
    (data as any)[key] = (data as any)[key].filter((x: any) => x && typeof x === 'object' && x.id != null);
  }
  if (!data.lists.some((l) => l.id === 'inbox')) data.lists.unshift(base.lists[0]);

  // Calendars: old backups have none, so give their events the original Personal one.
  const seen = new Set<string>();
  data.calendars = data.calendars.filter((c) => {
    const id = String(c.id);
    if (!id || seen.has(id)) return false;
    c.id = id;
    seen.add(id);
    return true;
  }).map((c) => ({
    id: c.id,
    name: String(c.name || 'Calendar').trim() || 'Calendar',
    color: COLORS.includes(c.color as any) ? c.color : 'blue',
    visible: c.visible !== false,
    reminders: c.reminders !== false,
    lead: c.lead == null || !Number.isFinite(Number(c.lead)) ? null : Math.max(0, Math.round(Number(c.lead))),
  }));
  if (!data.calendars.some((c) => c.id === 'personal')) data.calendars.unshift(base.calendars[0]);
  if (!data.calendars.some((c) => c.id === data.settings.defaultCalendar)) data.settings.defaultCalendar = data.calendars[0].id;
  data.settings.reminderLead = Number.isFinite(Number(data.settings.reminderLead)) ? Math.max(0, Math.round(Number(data.settings.reminderLead))) : 10;
  data.settings.systemNotificationLead = Number.isFinite(Number(data.settings.systemNotificationLead)) ? Math.max(0, Math.round(Number(data.settings.systemNotificationLead))) : 10;
  if (!Array.isArray(data.settings.systemCalendars)) data.settings.systemCalendars = [];

  // Migrate the single phone-calendar export of earlier versions into the per-calendar map.
  const exports: Record<string, PhoneCalRef> = isPlain(data.settings.calendarExports) ? { ...data.settings.calendarExports } : {};
  if (isPlain(data.settings.calendarExport) && !isPlain(exports.personal)) exports.personal = data.settings.calendarExport;
  data.settings.calendarExport = null;
  data.settings.calendarExports = Object.fromEntries(Object.entries(exports)
    .filter(([, v]) => isPlain(v) && v.id != null)
    .map(([k, v]) => [k, {
      id: Number(v.id), name: String(v.name || ''), account: String(v.account || ''),
      at: Number(v.at) || 0, count: Number(v.count) || 0,
    }]));

  for (const e of data.events) {
    e.calendarId = seen.has(e.calendarId) ? e.calendarId : 'personal';
    e.reminder = e.reminder == null || !Number.isFinite(Number(e.reminder)) ? null : Math.round(Number(e.reminder));
  }
  for (const h of data.habits) {
    if (!h.log || typeof h.log !== 'object') h.log = {};
    if (!Array.isArray(h.days)) h.days = [0, 1, 2, 3, 4, 5, 6];
  }
  if (!isPlain(data.ui)) data.ui = {};
  return data;
}

const listeners = new Set<(source: string) => void>();
let failed = false;
let volatile = false;

function write(): void {
  if (volatile) return; // a demo: nothing it shows or changes is kept
  try {
    localStorage.setItem(KEY, JSON.stringify(store.data));
    if (failed) { failed = false; emit('storage-ok'); }
  } catch (e: any) {
    // Out of space, or storage is switched off (private windows in some browsers).
    if (!failed) { failed = true; emit('storage-failed'); }
    console.warn(`Could not save: ${e?.message || e}`);
  }
}

const saveSoon = debounce(write, 250);

function emit(source: string): void {
  for (const fn of listeners) {
    try { fn(source); } catch (e: any) { console.error(e); }
  }
}

export const store = {
  data: blank() as Workspace,

  load(): boolean {
    let raw: any = null;
    try {
      raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    } catch (e: any) {
      console.warn(`Saved data could not be read: ${e?.message || e}`);
    }
    this.data = normalize(raw);
    return raw !== null;
  },

  /**
   * Start from a clean, made-up workspace that is never saved, leaving whatever is
   * really stored on this device untouched (index.html?demo, used for store pictures).
   */
  startDemo(): void {
    volatile = true;
    this.data = blank();
    this.data.seeded = true;
  },

  /** Call after changing `data`. `source` names who did it. */
  commit(source = ''): void {
    saveSoon();
    emit(source);
  },

  /** Save without telling anyone: for remembering scroll positions, open tabs and the like. */
  touch(): void {
    saveSoon();
  },

  flush(): void {
    saveSoon.flush();
  },

  on(fn: (source: string) => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  /** Replace everything (import, reset). Throws if `raw` is not a workspace. */
  replace(raw: any): void {
    if (!isPlain(raw)) throw new Error('That file is not a Meridian backup.');
    const known = ['notes', 'tasks', 'events', 'habits'].some((k) => Array.isArray(raw[k]));
    if (!known) throw new Error('That file is not a Meridian backup.');
    this.data = normalize(raw);
    write();
    emit('replace');
  },

  reset(): void {
    this.data = blank();
    this.data.seeded = true;
    write();
    emit('replace');
  },

  export(): string {
    return JSON.stringify({ app: 'meridian', exported: new Date().toISOString(), ...this.data }, null, 2);
  },

  /** Rough size of what is stored, in bytes. */
  size(): number {
    try {
      return (localStorage.getItem(KEY) || '').length;
    } catch {
      return 0;
    }
  },
};

// A tab being closed or an app being put away must not lose the last quarter second.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => store.flush());
  document.addEventListener('visibilitychange', () => { if (document.hidden) store.flush(); });
}