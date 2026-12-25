// Headless tests for backup validation, settings sanitization and corrupt save recovery.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { store, blank, normalize } from '../src/core/store.ts';

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.has(k) ? mem.get(k)! : null,
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
  clear: () => mem.clear(),
};

const fresh = () => { mem.clear(); store.data = blank(); store.corrupt = false; store.flush(); };
beforeEach(fresh);

test('replace rejects partial, unrelated and other-app files', () => {
  const bad = [
    { events: [{ id: 'e1' }] },
    { tasks: [], notes: [] },
    { app: 'meridian-calendar', version: 1, settings: {}, events: [], notes: [] },
    { app: 'other-app', version: 1, settings: {}, events: [], notes: [] },
    { app: 'meridian', hello: 'world' },
    { version: 1, settings: {}, events: [] }, // only one collection array
    null,
    [],
    'meridian backup',
  ];
  for (const file of bad) assert.throws(() => store.replace(file), /not a Meridian backup/i);
  assert.equal(store.data.tasks.length, 0);
});

test('replace accepts genuine full backups and legacy workspaces', () => {
  store.data = blank();
  store.data.tasks.push({ id: 't1', title: 'Keep me' } as any);
  store.data.notes.push({ id: 'n1', title: 'Also me' } as any);
  const backup = JSON.parse(store.export());
  assert.equal(backup.app, 'meridian');
  assert.ok(backup.exported);

  store.data = blank();
  store.replace(backup);
  assert.deepEqual(store.data.tasks.map((t) => t.title), ['Keep me']);
  assert.deepEqual(store.data.notes.map((n) => n.title), ['Also me']);

  // A pre-multi-calendar workspace has no app marker and no calendars collection.
  const legacy = { ...blank() };
  delete (legacy as any).calendars;
  delete legacy.settings.calendarExports;
  store.replace(legacy);
  assert.equal(store.data.calendars[0].id, 'personal');
  assert.equal(store.data.tasks.length, 0);
});

test('normalize sanitizes malformed settings so the UI cannot break', () => {
  const raw: any = blank();
  raw.settings = {
    theme: { evil: true }, weekStart: 42, hour12: 'yes', reminders: 'on',
    systemNotifications: 1, reminderLead: 'abc', systemNotificationLead: -99,
    systemCalendars: '1,2', defaultCalendar: { nope: 1 },
    focus: { work: 'lots', short: -5, long: Infinity, every: 0, sound: 'true', auto: 1 },
    vault: { salt: 5, check: 'broken' },
    lastBackup: 'not a date',
  };
  const s = normalize(raw).settings as any;
  assert.equal(s.theme, 'system');
  assert.equal(s.weekStart, 0);
  assert.equal(typeof s.hour12, 'boolean');
  assert.equal(s.reminders, false);
  assert.equal(s.systemNotifications, false);
  assert.equal(s.reminderLead, 10);
  assert.equal(s.systemNotificationLead, 0);
  assert.deepEqual(s.systemCalendars, []);
  assert.equal(s.defaultCalendar, 'personal');
  assert.deepEqual(s.focus, { work: 25, short: 1, long: 15, every: 2, sound: true, auto: false });
  assert.equal(s.vault, null);
  assert.equal(s.lastBackup, null);

  const good = normalize({ ...blank(), settings: { ...blank().settings, theme: 'dark', weekStart: 1, hour12: false, reminders: true, systemNotifications: true, systemCalendars: [3, '4', 'x'], focus: { work: 50, short: 7, long: 20, every: 3, sound: false, auto: true }, lastBackup: 1766000000000 } }).settings as any;
  assert.equal(good.theme, 'dark');
  assert.equal(good.weekStart, 1);
  assert.equal(good.hour12, false);
  assert.equal(good.reminders, true);
  assert.equal(good.systemNotifications, true);
  assert.deepEqual(good.systemCalendars, [3, 4]);
  assert.deepEqual(good.focus, { work: 50, short: 7, long: 20, every: 3, sound: false, auto: true });
  assert.equal(good.lastBackup, 1766000000000);
});

test('corrupted saved data is preserved under meridian.v1.corrupt and never seeded over', () => {
  const broken = '{"version":1,"tasks":[{"id":"t1"';
  mem.set('meridian.v1', broken);
  assert.equal(store.load(), false);
  assert.equal(store.corrupt, true);
  assert.equal(store.corruptData(), broken);
  assert.equal(mem.get('meridian.v1.corrupt'), broken);
  assert.equal(mem.get('meridian.v1'), broken); // not overwritten with a blank or seeded workspace
  assert.equal(store.data.seeded, false);
  assert.equal(store.data.tasks.length, 0);

  // Restoring a real backup clears the corrupt state.
  const backup = JSON.parse(store.export());
  store.replace(backup);
  assert.equal(store.corrupt, false);
  assert.equal(mem.has('meridian.v1.corrupt'), false);
});
