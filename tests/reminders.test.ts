// Headless tests for upcomingReminders(): which timed tasks and events raise a
// notification, when, and how the lead times, switches and caps apply.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { store, blank } from '../src/core/store.ts';
import { addDays, ymd } from '../src/core/util.ts';
import { addCalendar, addEvent, addTask, reminderLead, upcomingReminders } from '../src/core/model.ts';

// Thursday 19 November 2026, 10:00 local.
const NOW = new Date(2026, 10, 19, 10, 0);
const day = (n) => addDays(ymd(NOW), n);
const at = (n, hm) => {
  const [hh, mm] = hm.split(':').map(Number);
  return new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + n, hh, mm).getTime();
};
const fresh = () => { store.data = blank(); };
const next = (...args) => upcomingReminders(NOW, ...args);
const find = (rows, title) => rows.find((r) => r.title === title);

test('reminders: calendar default lead, calendar lead and per-event lead', () => {
  fresh();
  store.data.settings.reminderLead = 10;
  addEvent({ id: 'def', title: 'Default lead', date: day(0), start: '12:00' });
  assert.equal(reminderLead(store.data.events[0]), 10);
  let rows = next();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].at.getTime(), at(0, '11:50'));
  assert.equal(rows[0].key, 'e:def:2026-11-19');
  assert.equal(rows[0].body, '10 min before · 12:00');

  // A calendar's own lead overrides the global default; an event overrides both.
  store.data.calendars[0].lead = 30;
  assert.equal(reminderLead(store.data.events[0]), 30);
  rows = next();
  assert.equal(rows[0].at.getTime(), at(0, '11:30'));
  assert.match(rows[0].body, /^30 min before/);

  addEvent({ id: 'ovr', title: 'Event lead', date: day(0), start: '13:00', reminder: 5 });
  rows = next();
  assert.equal(find(rows, 'Event lead').at.getTime(), at(0, '12:55'));
  assert.match(find(rows, 'Event lead').body, /^5 min before/);

  // With more than one calendar the calendar name is part of the body.
  addCalendar({ id: 'work', name: 'Work', lead: 60 });
  addEvent({ id: 'wk', title: 'Planning', date: day(0), start: '14:00', calendarId: 'work' });
  rows = next();
  assert.equal(find(rows, 'Planning').at.getTime(), at(0, '13:00'));
  assert.match(find(rows, 'Planning').body, / · Work$/);
});

test('reminders: per-event -1 is off and 0 fires at the start', () => {
  fresh();
  addEvent({ id: 'off', title: 'No reminder', date: day(0), start: '12:00', reminder: -1 });
  addEvent({ id: 'now', title: 'At start', date: day(0), start: '13:00', reminder: 0, place: 'Room 4' });
  assert.equal(reminderLead(store.data.events[0]), -1);
  assert.equal(reminderLead(store.data.events[1]), 0);
  const rows = next();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].key, 'e:now:2026-11-19');
  assert.equal(rows[0].at.getTime(), at(0, '13:00'));
  assert.equal(rows[0].body, 'Starts now · 13:00 · Room 4');
});

test('reminders: a calendar with reminders off suppresses its events', () => {
  fresh();
  addCalendar({ id: 'quiet', name: 'Quiet', reminders: false, lead: 10 });
  addEvent({ id: 'q1', title: 'Quiet event', date: day(0), start: '12:00', calendarId: 'quiet' });
  addEvent({ id: 'q2', title: 'Quiet override', date: day(0), start: '13:00', calendarId: 'quiet', reminder: 5 });
  addEvent({ id: 'p1', title: 'Personal event', date: day(0), start: '14:00' });
  const rows = next();
  assert.deepEqual(rows.map((r) => r.title), ['Personal event']);
});

test('reminders: a hidden calendar still raises reminders', () => {
  fresh();
  addCalendar({ id: 'hidden', name: 'Hidden', visible: false, reminders: true, lead: 15 });
  addEvent({ id: 'h1', title: 'Hidden event', date: day(0), start: '12:00', calendarId: 'hidden' });
  const rows = next();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, 'Hidden event');
  assert.equal(rows[0].at.getTime(), at(0, '11:45'));
  assert.match(rows[0].body, / · Hidden$/);
});

test('reminders: timed tasks, past and undated tasks', () => {
  fresh();
  addTask({ id: 't1', title: 'Send invoice', due: day(0), time: '11:00' });
  addTask({ id: 't2', title: 'Already past', due: day(0), time: '09:00' });
  addTask({ id: 't3', title: 'No time', due: day(0), time: null });
  addTask({ id: 't4', title: 'Finished', due: day(0), time: '12:00', done: true });
  addTask({ id: 't5', title: 'Tomorrow', due: day(1), time: '09:00' });
  addEvent({ id: 'e1', title: 'Lunch', date: day(0), start: '12:00' });

  const rows = next();
  assert.deepEqual(rows.map((r) => r.title), ['Send invoice', 'Lunch', 'Tomorrow']);
  assert.deepEqual(rows.map((r) => r.at.getTime()), [at(0, '11:00'), at(0, '11:50'), at(1, '09:00')]);
  assert.equal(rows[0].key, 't:t1:2026-11-19');
  assert.equal(rows[0].body, 'Task due now');
});

test('reminders: repeating events get a reminder on each occurrence in range', () => {
  fresh();
  addEvent({ id: 'daily', title: 'Standup', date: day(0), start: '12:00', repeat: { unit: 'day', n: 1 }, reminder: 0 });
  assert.deepEqual(next(2).map((r) => r.key), [
    'e:daily:' + day(0), 'e:daily:' + day(1), 'e:daily:' + day(2),
  ]);
});

test('reminders: 14-day event window and 40-item cap keep the soonest', () => {
  fresh();
  const times = ['10:30', '12:00', '15:00'];
  for (let d = 0; d <= 16; d++) {
    times.forEach((hm, k) => addEvent({ id: `e${d}-${k}`, title: `D${d}T${k}`, date: day(d), start: hm, reminder: 0 }));
  }
  // Default window: days 0..14 inclusive; day 15 and beyond are excluded.
  const all = next();
  assert.equal(all.length, 40); // capped at 40 even though 45 events fall in the window
  assert.equal(all[0].key, 'e:e0-0:' + day(0));
  assert.equal(all.at(-1).key, 'e:e13-0:' + day(13));
  for (let i = 1; i < all.length; i++) assert.ok(all[i - 1].at <= all[i].at);

  // A narrower window still includes the boundary day, and an explicit limit wins.
  assert.equal(next(2, 100).length, 9); // days 0..2, 3 events each
  assert.deepEqual(next(2, 3).map((r) => r.key), [
    'e:e0-0:' + day(0), 'e:e0-1:' + day(0), 'e:e0-2:' + day(0),
  ]);
});
