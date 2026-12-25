// Everything the app knows lives in one object, kept in this device's localStorage.
// There is no server: nothing here is ever sent anywhere.
//
// Views change `store.data` directly and then call `store.commit(source)`, which
// schedules a save and tells listeners who made the change (so a view does not
// redraw itself in the middle of its own edit).

import { debounce, COLORS } from './util.ts';
import type { Workspace, PhoneCalRef } from './types.ts';

const KEY = 'meridian.v1';
const CORRUPT_KEY = 'meridian.v1.corrupt';
const COLLECTIONS = ['lists', 'calendars', 'tasks', 'events', 'notes', 'habits', 'sessions'] as const;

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

const bool = (v: any, fallback: boolean): boolean => typeof v === 'boolean' ? v : fallback;
const num = (v: any, fallback: number, min: number, max: number): number =>
  v == null || v === '' || typeof v === 'boolean' || !Number.isFinite(Number(v))
    ? fallback : Math.min(max, Math.max(min, Math.round(Number(v))));

/** Never let a malformed or imported settings value break the UI. */
function sanitizeSettings(settings: any, base: Workspace['settings']): Workspace['settings'] {
  const s: Workspace['settings'] & { lastBackup?: number | null } = { ...base, ...(isPlain(settings) ? settings : {}) };
  s.theme = s.theme === 'light' || s.theme === 'dark' ? s.theme : 'system';
  s.weekStart = Number(s.weekStart) === 1 ? 1 : 0;
  s.hour12 = bool(s.hour12, base.hour12);
  s.reminders = bool(s.reminders, false);
  s.systemNotifications = bool(s.systemNotifications, false);
  s.systemNotificationLead = num(s.systemNotificationLead, 10, 0, 1440);
  s.vault = isPlain(s.vault) && typeof s.vault.salt === 'string' && isPlain(s.vault.check)
    && typeof s.vault.check.iv === 'string' && typeof s.vault.check.ct === 'string'
    ? { salt: s.vault.salt, check: { iv: s.vault.check.iv, ct: s.vault.check.ct } }
    : null;
  s.focus = {
    work: num(s.focus?.work, 25, 1, 180),
    short: num(s.focus?.short, 5, 1, 60),
    long: num(s.focus?.long, 15, 1, 120),
    every: num(s.focus?.every, 4, 2, 12),
    sound: bool(s.focus?.sound, true),
    auto: bool(s.focus?.auto, false),
  };
  s.systemCalendars = Array.isArray(s.systemCalendars)
    ? s.systemCalendars.map(Number).filter((n) => Number.isFinite(n) && n >= 0)
    : [];
  s.lastBackup = Number.isFinite(Number((s as any).lastBackup)) && Number((s as any).lastBackup) > 0
    ? Number((s as any).lastBackup) : null;
  return s;
}

/** Fill in anything a saved or imported workspace lacks, without trusting its shape. */
export function normalize(raw: any): Workspace {
  const base = blank();
  if (!isPlain(raw)) return base;
  const data: Workspace = { ...base };
  for (const key of Object.keys(base) as Array<keyof Workspace>) {
    if (raw[key] !== undefined) (data as any)[key] = raw[key];
  }
  data.settings = sanitizeSettings(raw.settings, base.settings);
  data.profile = { xp: Math.max(0, Number(raw.profile?.xp) || 0) };
  data.version = Number.isFinite(Number(raw.version)) ? Math.max(1, Math.round(Number(raw.version))) : 1;
  data.seeded = raw.seeded === true;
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
  data.settings.defaultCalendar = data.calendars.some((c) => c.id === String(data.settings.defaultCalendar))
    ? String(data.settings.defaultCalendar) : data.calendars[0].id;
  data.settings.reminderLead = num(data.settings.reminderLead, 10, 0, 1440);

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
let corruptRaw: string | null = null;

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
  /** True when saved data was unreadable and preserved under meridian.v1.corrupt. */
  corrupt: false,
  /** The preserved, unreadable string (in memory) after a corrupt load. */
  corruptData(): string | null { return corruptRaw; },

  load(): boolean {
    let raw: any = null;
    corruptRaw = null;
    this.corrupt = false;
    let saved: string | null = null;
    try { saved = localStorage.getItem(KEY); } catch { /* storage off */ }
    if (saved) {
      try {
        raw = JSON.parse(saved);
      } catch (e: any) {
        // Preserve the unreadable string before anything can overwrite it.
        corruptRaw = saved;
        this.corrupt = true;
        try { localStorage.setItem(CORRUPT_KEY, saved); } catch { /* storage off */ }
        console.warn(`Saved data could not be read: ${e?.message || e}`);
      }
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

  /** Replace everything (import, reset). Throws if `raw` is not a Meridian backup. */
  replace(raw: any): void {
    if (!isPlain(raw) || (raw.app !== undefined && raw.app !== 'meridian')) {
      throw new Error('That file is not a Meridian backup.');
    }
    const present = COLLECTIONS.filter((k) => Array.isArray(raw[k]));
    const full = present.length >= 2 && isPlain(raw.settings);
    const genuine = raw.app === 'meridian' ? full : Number.isFinite(Number(raw.version)) && raw.version != null && full;
    if (!genuine) throw new Error('That file is not a Meridian backup.');
    this.data = normalize(raw);
    this.corrupt = false;
    corruptRaw = null;
    try { localStorage.removeItem(CORRUPT_KEY); } catch { /* storage off */ }
    write();
    emit('replace');
  },

  reset(): void {
    this.data = blank();
    this.data.seeded = true;
    this.corrupt = false;
    corruptRaw = null;
    try { localStorage.removeItem(CORRUPT_KEY); } catch { /* storage off */ }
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