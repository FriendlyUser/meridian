// Headless tests for calendar export/reimport: ICS round-trip, external files,
// merge/replace rules and Meridian calendar JSON round-trip.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { calendarToIcs, icsToCalendar, calendarToJson, jsonToCalendar, importIntoCalendar, fold } from '../src/core/ical.ts';

const cal = { id: 'c_work', name: 'Work, Projects; 2026', color: 'violet', visible: true, reminders: true, lead: 15 };
const events = [
  {
    id: 'e_timed', title: 'Stand-up: sync, review', date: '2026-11-19', endDate: null,
    start: '09:30', end: '10:00', color: null, notes: 'Bring numbers;\ncheck "Q4" \\ done',
    place: 'Room 4, Floor 2', repeat: { unit: 'weekday', n: 1 }, reminder: null, calendarId: 'c_work',
  },
  {
    id: 'e_allday', title: 'Trip to Lisbon', date: '2026-12-03', endDate: '2026-12-06',
    start: null, end: null, color: 'gold', notes: 'Train at 8', place: '', repeat: null, reminder: -1, calendarId: 'c_work',
  },
  {
    id: 'e_long', title: 'A very long event title that must be folded across several iCalendar content lines because it exceeds seventy-five octets',
    date: '2026-12-10', endDate: null, start: '14:00', end: '15:30', color: 'mint', notes: '',
    place: '', repeat: { unit: 'week', n: 2 }, reminder: 0, calendarId: 'c_work',
  },
];

test('ICS export: header, escaping, folding and calendar metadata', () => {
  const ics = calendarToIcs(cal, events, { defaultLead: 10, now: new Date('2026-11-19T12:00:00Z') });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(ics.includes('X-WR-CALNAME:Work\\, Projects\\; 2026\r\n'));
  assert.ok(ics.includes('UID:e_timed@meridian.offline'));
  assert.ok(ics.includes('SUMMARY:Stand-up: sync\\, review'));
  assert.ok(ics.includes('DESCRIPTION:Bring numbers\\;\\ncheck "Q4" \\\\ done'));
  assert.ok(ics.includes('LOCATION:Room 4\\, Floor 2'));
  assert.ok(ics.includes('RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'));
  assert.ok(ics.includes('TRIGGER:-PT15M')); // from calendar lead
  assert.ok(ics.includes('TRIGGER:-PT0S')); // reminder 0
  assert.ok(!ics.includes('TRIGGER', ics.indexOf('UID:e_allday')) || ics.slice(ics.indexOf('UID:e_allday'), ics.indexOf('UID:e_long')).indexOf('TRIGGER') < 0);
  // Every physical line fits RFC 5545's 75-octet limit.
  const enc = new TextEncoder();
  for (const line of ics.split('\r\n')) assert.ok(enc.encode(line).length <= 75, `line too long: ${line}`);
  assert.equal(fold('a'.repeat(200)).split('\r\n').length, 3);
});

test('ICS round-trip: events come back with their dates, repeats, reminders and colours', () => {
  const ics = calendarToIcs(cal, events, { defaultLead: 10 });
  const parsed = icsToCalendar(ics);
  assert.equal(parsed.name, cal.name);
  assert.equal(parsed.events.length, 3);
  const [timed, allDay, long] = parsed.events;
  assert.deepEqual(
    { ...timed, calendarId: 'c_work' },
    { ...events[0], reminder: 15 }, // calendar lead resolved into a VALARM
  );
  assert.deepEqual({ ...allDay, calendarId: 'c_work' }, events[1]);
  assert.deepEqual({ ...long, calendarId: 'c_work' }, events[2]);
});

test('ICS import: external calendar with folded lines, UTC times, RRULE and VALARM', () => {
  const external = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Team Calendar',
    'BEGIN:VEVENT',
    'UID:abc-123@google.com',
    'DTSTAMP:20261119T120000Z',
    'DTSTART;VALUE=DATE:20261123',
    'DTEND;VALUE=DATE:20261125',
    'SUMMARY:Offline meeting',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:xyz-789@google.com',
    'DTSTART:20261120T150000Z',
    'DTEND:20261120T160000Z',
    'RRULE:FREQ=WEEKLY;INTERVAL=2',
    'SUMMARY:Very long external title that is folded ',
    ' over two lines',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-PT30M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const parsed = icsToCalendar(external);
  assert.equal(parsed.name, 'Team Calendar');
  assert.equal(parsed.events.length, 2);
  assert.equal(parsed.events[0].date, '2026-11-23');
  assert.equal(parsed.events[0].endDate, '2026-11-24'); // DTEND is exclusive
  assert.equal(parsed.events[0].start, null);
  assert.equal(parsed.events[1].title, 'Very long external title that is folded over two lines');
  assert.deepEqual(parsed.events[1].repeat, { unit: 'week', n: 2 });
  assert.equal(parsed.events[1].reminder, 30);
});

test('calendar JSON round-trip preserves settings and events, and rejects other files', () => {
  const text = calendarToJson(cal, events);
  const parsed = jsonToCalendar(text);
  assert.deepEqual(parsed.calendar, { name: cal.name, color: 'violet', visible: true, reminders: true, lead: 15 });
  assert.equal(parsed.events.length, 3);
  assert.deepEqual(parsed.events[1].endDate, '2026-12-06');
  assert.deepEqual(parsed.events[0].repeat, { unit: 'weekday', n: 1 });
  assert.throws(() => jsonToCalendar('{"app":"meridian"}'), /not a Meridian calendar export/);
  assert.throws(() => jsonToCalendar('not json'), /not valid JSON/);
});

test('import into a calendar: merge updates by id, replace drops old events', () => {
  const existing = [
    { id: 'a', calendarId: 'c1', title: 'Old A' },
    { id: 'b', calendarId: 'c1', title: 'Keep B' },
    { id: 'c', calendarId: 'c2', title: 'Other calendar' },
  ];
  const incoming = [
    { id: 'a', title: 'New A', date: '2026-11-19' },
    { id: 'd', title: 'New D', date: '2026-11-20' },
    { id: 'd', title: 'Duplicate D', date: '2026-11-21' },
  ];
  let n = 0;
  const makeId = () => `gen${++n}`;
  const merged = importIntoCalendar('c1', incoming, existing, { makeId });
  assert.deepEqual({ added: merged.added, updated: merged.updated, removed: merged.removed }, { added: 2, updated: 1, removed: 0 });
  assert.equal(existing.find((e) => e.id === 'a').title, 'New A');
  assert.equal(existing.find((e) => e.id === 'b').title, 'Keep B');
  assert.equal(existing.filter((e) => e.calendarId === 'c1').length, 4);
  assert.equal(existing.filter((e) => e.calendarId === 'c2').length, 1);

  const after = [{ id: 'old', calendarId: 'c1', title: 'Old' }, { id: 'other', calendarId: 'c2', title: 'Other' }];
  const replaced = importIntoCalendar('c1', [{ id: 'new', title: 'New', date: '2026-11-19' }], after, { replace: true, makeId });
  assert.deepEqual({ added: replaced.added, removed: replaced.removed }, { added: 1, removed: 1 });
  assert.deepEqual(after.map((e) => e.id), ['other', 'new']);
});