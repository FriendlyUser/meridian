// Calendar export and reimport, on-device only.
//
// Two formats, both pure strings so all rules are headless-testable:
//   * .ics  – RFC 5545 iCalendar for Google Calendar, Apple, Outlook, etc.
//   * .json – exact Meridian calendar round-trip (colours, visibility, reminder rules).
//
// ICS uses UTC for timed events and VALUE=DATE for all-day ones, so it round-trips
// through other calendar apps without timezone drift on this device. Meridian-specific
// metadata rides along in X-MERIDIAN-* properties and is ignored by other apps.

import { pad, addDays, ymd, COLORS } from './util.ts';
import { rrule, durationSeconds } from './calexport.ts';

const UID_SUFFIX = '@meridian.offline';
const SAFE_ID = /^[\w-]{1,64}$/;
const DAY = 864e5;

// ---- Text escaping (RFC 5545 section 3.3.11) ---------------------------------

const escText = (s) => String(s ?? '')
  .replace(/\\/g, '\\\\')
  .replace(/\r\n|\n|\r/g, '\\n')
  .replace(/;/g, '\\;')
  .replace(/,/g, '\\,');

const unescText = (s) => String(s ?? '').replace(/\\([\\n;,])/g, (_, c) => c === 'n' ? '\n' : c);

/** Fold a content line to 75 octets, as RFC 5545 requires. */
export function fold(line) {
  const enc = new TextEncoder();
  const out = [];
  let cur = '';
  let size = 0;
  for (const ch of line) {
    const bytes = enc.encode(ch).length;
    if (size + bytes > 75) { out.push(cur); cur = ' ' + ch; size = 1 + bytes; }
    else { cur += ch; size += bytes; }
  }
  out.push(cur);
  return out.join('\r\n');
}

const icsDate = (day) => String(day).replace(/-/g, '');
const utcStamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

/** A local calendar day + HH:MM as a UTC timestamp, so UTC ICS round-trips exactly. */
function localStamp(day, hm) {
  const [y, m, d] = String(day).split('-').map(Number);
  const [hh, mm] = String(hm).split(':').map(Number);
  return new Date(y, m - 1, d, hh || 0, mm || 0).getTime();
}

/** Turn a UTC timestamp back into this device's local day and HH:MM. */
function fromUtcStamp(ms) {
  const d = new Date(ms);
  return { date: ymd(d), hm: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

function icsDuration(seconds) {
  const s = Math.max(1, Math.round(seconds));
  if (s % 86400 === 0) return `P${s / 86400}D`;
  if (s % 3600 === 0) return `PT${s / 3600}H`;
  if (s % 60 === 0) return `PT${s / 60}M`;
  return `PT${s}S`;
}

/** Minutes before an event's start to remind, falling back through calendar → default. */
function leadOf(ev, calendar, defaultLead) {
  if (typeof ev.reminder === 'number' && Number.isFinite(ev.reminder)) return ev.reminder;
  if (typeof calendar?.lead === 'number' && Number.isFinite(calendar.lead)) return calendar.lead;
  return defaultLead;
}

function alarmLines(lead, summary) {
  if (lead == null || lead < 0) return [];
  return [
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escText(summary)}`,
    `TRIGGER:${lead ? `-PT${lead}M` : '-PT0S'}`,
    'END:VALARM',
  ];
}

/**
 * Export one Meridian calendar to an RFC 5545 iCalendar string.
 * @param {{ name?: string, color?: string }} calendar
 * @param {any[]} events
 * @param {{ defaultLead?: number, now?: Date }} [options]
 */
export function calendarToIcs(calendar, events, { defaultLead = 10, now = new Date() } = {}) {
  const name = String(calendar?.name || 'Calendar').trim() || 'Calendar';
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Meridian//Offline Calendar//EN',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escText(name)}`,
    `X-MERIDIAN-CALENDAR:${escText(name)}`,
  ];
  const stamp = utcStamp(now);
  for (const ev of events) {
    if (!ev || !/^\d{4}-\d{2}-\d{2}$/.test(String(ev.date || ''))) continue;
    const id = SAFE_ID.test(String(ev.id)) ? String(ev.id) : `ev${lines.length}`;
    const title = String(ev.title || '').trim() || 'Untitled event';
    const rule = rrule(ev.repeat);
    const allDay = !/^\d{1,2}:\d{2}$/.test(String(ev.start || ''));
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${id}${UID_SUFFIX}`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`X-MERIDIAN-ID:${id}`);
    lines.push(`X-MERIDIAN-CALENDAR:${escText(name)}`);
    lines.push(`X-MERIDIAN-COLOR:${COLORS.includes(ev.color) ? ev.color : ''}`);
    lines.push(`X-MERIDIAN-REMINDER:${ev.reminder == null ? '' : ev.reminder}`);
    lines.push(`CATEGORIES:${escText(name)}`);
    lines.push(`SUMMARY:${escText(title)}`);
    if (ev.notes) lines.push(`DESCRIPTION:${escText(ev.notes)}`);
    if (ev.place) lines.push(`LOCATION:${escText(ev.place)}`);

    if (allDay) {
      const last = /^\d{4}-\d{2}-\d{2}$/.test(String(ev.endDate)) && ev.endDate > ev.date ? ev.endDate : ev.date;
      lines.push(`DTSTART;VALUE=DATE:${icsDate(ev.date)}`);
      if (rule) lines.push(`DURATION:P${Math.round((Date.parse(last + 'T00:00:00Z') - Date.parse(ev.date + 'T00:00:00Z')) / DAY) + 1}D`);
      else lines.push(`DTEND;VALUE=DATE:${icsDate(addDays(last, 1))}`);
    } else {
      const start = localStamp(ev.date, ev.start);
      const last = /^\d{4}-\d{2}-\d{2}$/.test(String(ev.endDate)) && ev.endDate > ev.date ? ev.endDate : ev.date;
      let end = /^\d{1,2}:\d{2}$/.test(String(ev.end || '')) ? localStamp(last, ev.end) : start + 3600000;
      if (end <= start) end = start + 3600000;
      lines.push(`DTSTART:${utcStamp(new Date(start))}`);
      if (rule) lines.push(`DURATION:${icsDuration((end - start) / 1000)}`);
      else lines.push(`DTEND:${utcStamp(new Date(end))}`);
    }
    if (rule) lines.push(`RRULE:${rule}`);
    lines.push(...alarmLines(leadOf(ev, calendar, defaultLead), title));
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

// ---- ICS parsing --------------------------------------------------------------

function parseRrule(text) {
  const parts = new Map(String(text || '').split(';').map((p) => {
    const i = p.indexOf('=');
    return i < 0 ? ['', ''] : [p.slice(0, i).toUpperCase(), p.slice(i + 1).toUpperCase()];
  }));
  const n = Math.max(1, Math.round(Number(parts.get('INTERVAL')) || 1));
  const freq = parts.get('FREQ');
  if (freq === 'DAILY') return { unit: 'day', n };
  if (freq === 'WEEKLY') {
    if (n === 1 && parts.get('BYDAY') === 'MO,TU,WE,TH,FR') return { unit: 'weekday', n: 1 };
    return { unit: 'week', n };
  }
  if (freq === 'MONTHLY') return { unit: 'month', n };
  if (freq === 'YEARLY') return { unit: 'year', n };
  return null;
}

function triggerMinutes(text) {
  // RFC 5545 durations: -PT15M, -PT1H, -P1D, -PT0S.
  const m = /^(-)?P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/i.exec(String(text || '').trim());
  if (!m || !m[1]) return null;
  const mins = (Number(m[2]) || 0) * 1440 + (Number(m[3]) || 0) * 60 + (Number(m[4]) || 0);
  return Number.isFinite(mins) ? mins : null;
}

function parseDateValue(value, params) {
  const v = String(value || '').trim();
  let d = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (d && (params.VALUE === 'DATE' || !v.includes('T'))) {
    return { date: `${d[1]}-${d[2]}-${d[3]}`, hm: null, allDay: true };
  }
  d = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(v);
  if (!d) return null;
  const [, y, mo, day, hh, mm, , z] = d;
  if (z || !params.TZID || /^(UTC|GMT|Etc\/UTC)$/i.test(params.TZID)) {
    const ms = Date.UTC(Number(y), Number(mo) - 1, Number(day), Number(hh), Number(mm));
    const local = fromUtcStamp(ms);
    return { ...local, hm: local.hm, allDay: false };
  }
  // A floating or TZID time: take its wall-clock time as local.
  return { date: `${y}-${mo}-${day}`, hm: `${hh}:${mm}`, allDay: false };
}

function splitProp(line) {
  const colon = line.indexOf(':');
  if (colon < 0) return null;
  const left = line.slice(0, colon).toUpperCase();
  const semi = left.indexOf(';');
  const name = semi < 0 ? left : left.slice(0, semi);
  const params = {};
  if (semi >= 0) for (const p of left.slice(semi + 1).split(';')) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1);
  }
  return { name, params, value: line.slice(colon + 1) };
}

/**
 * Parse an iCalendar string into Meridian events (without calendarId, which the
 * caller assigns to the target calendar).
 */
export function icsToCalendar(text: string, { makeId }: { makeId?: () => string } = {}): { name: string; events: any[] } {
  const newId = makeId || (() => `imp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
  const lines = String(text || '').replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  let name = '';
  let inEvent = false;
  let inAlarm = false;
  let props: Record<string, { name: string; params: Record<string, string>; value: string }> = {};
  let alarmTrigger: number | null = null;
  const events: any[] = [];
  const finish = () => {
    const start = parseDateValue(props.DTSTART?.value, props.DTSTART?.params || {});
    if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start.date)) return;
    const id = props['X-MERIDIAN-ID']?.value || String(props.UID?.value || '').replace(UID_SUFFIX, '');
    const rawReminder = props['X-MERIDIAN-REMINDER']?.value;
    const reminder = rawReminder === '' || rawReminder == null
      ? (alarmTrigger != null ? alarmTrigger : null)
      : (Number.isFinite(Number(rawReminder)) ? Math.round(Number(rawReminder)) : null);
    const ev = {
      id: SAFE_ID.test(id) ? id : newId(),
      title: unescText(props.SUMMARY?.value) || 'Untitled event',
      date: start.date,
      endDate: null,
      start: start.allDay ? null : start.hm,
      end: null,
      notes: unescText(props.DESCRIPTION?.value || ''),
      place: unescText(props.LOCATION?.value || ''),
      repeat: parseRrule(props.RRULE?.value),
      reminder,
      color: COLORS.includes(props['X-MERIDIAN-COLOR']?.value as any) ? props['X-MERIDIAN-COLOR'].value : null,
    };
    if (start.allDay) {
      if (props.DTEND?.value) {
        const end = parseDateValue(props.DTEND.value, props.DTEND.params || {});
        if (end?.date && end.date > start.date) ev.endDate = addDays(end.date, -1);
      } else if (props.DURATION?.value) {
        const secs = durationSeconds(props.DURATION.value);
        if (secs > 0) ev.endDate = addDays(start.date, Math.max(1, Math.round(secs / DAY)) - 1);
      }
    } else {
      if (props.DTEND?.value) {
        const end = parseDateValue(props.DTEND.value, props.DTEND.params || {});
        if (end && !end.allDay) {
          const startMs = localStamp(start.date, start.hm);
          const endMs = localStamp(end.date, end.hm);
          if (endMs > startMs) {
            ev.end = end.hm;
            if (end.date > start.date) ev.endDate = end.date;
          }
        }
      } else if (props.DURATION?.value) {
        const secs = durationSeconds(props.DURATION.value);
        if (secs > 0) {
          const end = fromUtcStamp(localStamp(start.date, start.hm) + secs * 1000);
          ev.end = end.hm;
          if (end.date > start.date) ev.endDate = end.date;
        }
      }
    }
    events.push(ev);
  };
  for (const line of lines) {
    const prop = splitProp(line);
    if (!prop) continue;
    if (prop.name === 'BEGIN' && prop.value.toUpperCase() === 'VEVENT') { inEvent = true; props = {}; alarmTrigger = null; inAlarm = false; continue; }
    if (prop.name === 'END' && prop.value.toUpperCase() === 'VEVENT') { if (inEvent) finish(); inEvent = false; continue; }
    if (inEvent && prop.name === 'BEGIN' && prop.value.toUpperCase() === 'VALARM') { inAlarm = true; alarmTrigger = null; continue; }
    if (inEvent && prop.name === 'END' && prop.value.toUpperCase() === 'VALARM') { inAlarm = false; continue; }
    if (inAlarm) {
      if (prop.name === 'TRIGGER') { const m = triggerMinutes(prop.value); if (m != null) alarmTrigger = m; }
      continue; // alarm properties (ACTION, DESCRIPTION…) are not event properties
    }
    if (!name && (prop.name === 'X-WR-CALNAME' || prop.name === 'X-MERIDIAN-CALENDAR')) name = unescText(prop.value);
    if (!inEvent) continue;
    if (!props[prop.name]) props[prop.name] = prop;
    else if (prop.name === 'CATEGORIES' && !name) name = unescText(prop.value.split(',')[0]);
  }
  return { name: name || 'Imported calendar', events };
}

// ---- Meridian calendar JSON round-trip ----------------------------------------

export function calendarToJson(calendar, events) {
  return JSON.stringify({
    app: 'meridian-calendar', version: 1, exported: new Date().toISOString(),
    calendar: { name: calendar.name, color: calendar.color, visible: calendar.visible !== false, reminders: calendar.reminders !== false, lead: calendar.lead ?? null },
    events: events.map((e) => ({ ...e })),
  }, null, 2);
}

/** Parse and validate a Meridian calendar JSON file. Throws on anything else. */
export function jsonToCalendar(text) {
  let raw;
  try { raw = JSON.parse(String(text)); } catch { throw new Error('That file is not valid JSON.'); }
  if (!raw || raw.app !== 'meridian-calendar' || !raw.calendar || typeof raw.calendar !== 'object' || !Array.isArray(raw.events)) {
    throw new Error('That file is not a Meridian calendar export.');
  }
  const c = raw.calendar;
  const calendar = {
    name: String(c.name || 'Imported calendar').trim() || 'Imported calendar',
    color: COLORS.includes(c.color) ? c.color : 'blue',
    visible: c.visible !== false,
    reminders: c.reminders !== false,
    lead: c.lead == null || !Number.isFinite(Number(c.lead)) ? null : Math.max(0, Math.round(Number(c.lead))),
  };
  const events = raw.events.filter((e) => e && typeof e === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(e.date || '')))
    .map((e) => ({
      id: SAFE_ID.test(String(e.id)) ? String(e.id) : null,
      title: String(e.title || 'Untitled event').trim() || 'Untitled event',
      date: String(e.date),
      endDate: /^\d{4}-\d{2}-\d{2}$/.test(String(e.endDate || '')) && e.endDate > e.date ? e.endDate : null,
      start: /^\d{1,2}:\d{2}$/.test(String(e.start || '')) ? e.start : null,
      end: /^\d{1,2}:\d{2}$/.test(String(e.end || '')) ? e.end : null,
      color: COLORS.includes(e.color) ? e.color : null,
      notes: String(e.notes || ''),
      place: String(e.place || ''),
      repeat: e.repeat && ['day', 'weekday', 'week', 'month', 'year'].includes(e.repeat.unit)
        ? { unit: e.repeat.unit, n: Math.max(1, Math.round(Number(e.repeat.n) || 1)) } : null,
      reminder: e.reminder == null || !Number.isFinite(Number(e.reminder)) ? null : Math.round(Number(e.reminder)),
    }));
  return { calendar, events };
}

/**
 * Apply imported events to a target calendar, matching by id.
 * When replace is true, the target calendar's existing events are dropped first;
 * otherwise matching ids are updated and new ids added, leaving other events alone.
 */
export function importIntoCalendar(targetId: string, incoming: any[], existing: any[], { replace = false, makeId }: { replace?: boolean; makeId?: () => string } = {}) {
  const newId = makeId || (() => `imp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
  let removed = 0;
  if (replace) {
    for (let i = existing.length - 1; i >= 0; i--) {
      if (existing[i].calendarId === targetId) { existing.splice(i, 1); removed++; }
    }
  }
  const byId = replace ? new Map() : new Map(existing.filter((e) => e.calendarId === targetId).map((e) => [e.id, e]));
  const used = new Set(existing.map((e) => e.id));
  let added = 0;
  let updated = 0;
  for (const ev of incoming) {
    let id = ev.id && SAFE_ID.test(String(ev.id)) ? String(ev.id) : null;
    const have = !replace && id ? byId.get(id) : null;
    if (!have && (!id || used.has(id))) id = newId();
    let guard = 0;
    while (!have && used.has(id) && ++guard < 100) id = newId();
    used.add(id);
    const values = { ...ev, id, calendarId: targetId };
    if (have) { Object.assign(have, values); updated++; }
    else { existing.push(values); added++; }
  }
  return { added, updated, removed, skipped: incoming.length - added - updated };
}