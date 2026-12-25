// Reminders for timed tasks and events, with no server involved.
//
// In the Android app they are handed to the system as local notifications, so they
// arrive even when the app is closed. Meridian's own reminders respect each
// calendar's lead time and off switch; optionally, upcoming entries from the
// phone's own calendars can also raise a notification. Changes are applied as a
// diff against what is already pending: unchanged notifications are left alone,
// so the app never goes through a moment with nothing scheduled and never churns
// notifications it did not mean to touch.
// In a browser tab there is no way to wake a closed page: reminders show only
// while the tab is open, as a toast and (if allowed) a browser notification.

import { isNative } from './Device.ts';
import { store } from '../core/store.ts';
import { upcomingReminders, taskById } from '../core/model.ts';
import { timer } from '../core/timer.ts';
import { fmtDuration } from '../core/util.ts';
import { debounce } from '../core/util.ts';
import { toast } from '../ui/overlay.ts';
import { calendarAccess, phoneCalendars, systemCalendarEvents } from './CalendarExport.ts';

const enabled = () => !!store.data.settings.reminders;
const TIMER_ID = idOf('timer:finish');

/** A stable whole number for a reminder: Android identifies notifications by int. */
function idOf(key: string): number {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return Math.abs(hash) % 2000000000 + 1;
}

/** When a pending notification is set to fire, as epoch ms (Capacitor may give a Date or string). */
function scheduledAt(n: any): number | null {
  const at = n?.schedule?.at ?? n?.schedule;
  if (at == null) return null;
  const ms = at instanceof Date ? at.getTime() : typeof at === 'number' ? at : Date.parse(String(at));
  return Number.isFinite(ms) ? ms : null;
}

async function plugin() {
  const { LocalNotifications } = await import('@capacitor/local-notifications');
  return LocalNotifications;
}

/** Upcoming entries on the phone's calendars, turned into local notifications. */
async function systemNotifications(now) {
  const settings = store.data.settings;
  if (!settings.systemNotifications || !(await calendarAccess())) return [];
  const all = await phoneCalendars();
  const wanted = settings.systemCalendars?.length
    ? all.filter((c) => settings.systemCalendars.includes(c.id))
    : all;
  if (!wanted.length) return [];
  const events = await systemCalendarEvents(3, wanted.map((c) => c.id));
  const lead = settings.systemNotificationLead ?? 10;
  return events.map((ev) => {
    // Android stores all-day entries as midnight UTC; notify at nine on that local day.
    const at = ev.allDay
      ? (() => { const d = new Date(Number(ev.dtstart)); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 9, 0); })()
      : new Date(Number(ev.dtstart) - lead * 60000);
    return {
      id: idOf(`s:${ev.id}:${ev.dtstart}`),
      title: ev.title || 'Calendar event',
      body: `${lead ? `${lead} min before` : 'Starts now'} · phone calendar${ev.location ? ` · ${ev.location}` : ''}`,
      at,
    };
  }).filter((r) => r.at > now);
}


// ---- Focus timer: ping the phone when a session ends, even with the app closed ----

/** The title and body for the moment the running focus session ends. */
function timerNote(): { title: string; body: string; at: Date } | null {
  const s = timer.state;
  if (!s.running || !s.endsAt) return null;
  const minutes = store.data.settings.focus[s.mode];
  const task = store.data.ui.focusTask ? taskById(store.data.ui.focusTask) : null;
  return s.mode === 'work'
    ? {
      title: 'Focus complete',
      body: `${fmtDuration(minutes)} of focus done${task && !task.done ? ` on “${task.title}”` : ''}. Time for a break.`,
      at: new Date(s.endsAt),
    }
    : { title: 'Break over', body: 'Ready for the next focus session?', at: new Date(s.endsAt) };
}

/** Schedule the timer's own notification, asking for permission when a session starts. */
async function timerNotification() {
  if (!isNative()) return null;
  const note = timerNote();
  if (!note || note.at <= new Date()) return null;
  const notifications = await plugin();
  let status = await notifications.checkPermissions();
  if (status.display !== 'granted') status = await notifications.requestPermissions();
  if (status.display !== 'granted') return null;
  return {
    id: TIMER_ID,
    title: note.title,
    body: note.body,
    isExactNotification: false,
    schedule: { at: note.at, allowWhileIdle: true },
    note,
  };
}

/** Keep just the timer notification in step with the timer's state. */
async function syncTimer(): Promise<void> {
  if (!isNative()) return;
  try {
    const notifications = await plugin();
    const want = await timerNotification();
    const pending = await notifications.getPending();
    const current = pending.notifications.find((n: any) => n.id === TIMER_ID);
    if (current) await notifications.cancel({ notifications: [{ id: TIMER_ID }] });
    if (want) {
      await notifications.schedule({ notifications: [{ id: want.id, title: want.title, body: want.body, isExactNotification: false, schedule: want.schedule }] });
    }
  } catch (e: any) {
    console.warn(`Timer notification: ${e?.message || e}`);
  }
}

const syncNative = debounce(async () => {
  try {
    const notifications = await plugin();
    const now = new Date();
    // Work out everything we want before touching pending notifications: a kill
    // mid-sync then leaves either the old set or the new one, never an empty gap.
    const desired = new Map<number, { id: number; title: string; body: string; at: Date }>();
    if (enabled()) {
      const next = upcomingReminders(now, 14, 40).map((r) => ({ ...r, id: idOf(`m:${r.key}`) }));
      const system = await systemNotifications(now);
      for (const r of [...next, ...system].sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, 60)) {
        desired.set(r.id, r);
      }
      const timerNotice = await timerNotification();
      if (timerNotice) desired.set(timerNotice.id, { id: timerNotice.id, title: timerNotice.title, body: timerNotice.body, at: timerNotice.note.at });
    }
    // getPending is scoped to this app, so every id here is one we scheduled.
    // Keep the ones that still match; cancel only stale or moved ones.
    const pending = await notifications.getPending();
    const cancel: Array<{ id: number }> = [];
    const schedule: Array<{ id: number; title: string; body: string; at: Date }> = [];
    const seen = new Set<number>();
    for (const p of pending.notifications || []) {
      const id = Number(p.id);
      const want = desired.get(id);
      const at = scheduledAt(p);
      seen.add(id);
      if (!want || (at != null && Math.abs(at - want.at.getTime()) > 1000)) {
        cancel.push({ id });
      } else if (at == null) {
        // Without a readable time we cannot tell whether it is still right.
        cancel.push({ id });
        schedule.push(want);
      }
    }
    for (const [id, want] of desired) if (!seen.has(id)) schedule.push(want);
    if (cancel.length) await notifications.cancel({ notifications: cancel });
    if (schedule.length) {
      await notifications.schedule({
        notifications: schedule.map((r) => ({
          id: r.id,
          title: r.title,
          body: r.body,
          // Inexact on purpose: exact alarms need a special permission, and a reminder
          // that is a minute or two late is fine.
          isExactNotification: false,
          schedule: { at: r.at, allowWhileIdle: true },
        })),
      });
    }
  } catch (e: any) {
    console.warn(`Reminders: ${e?.message || e}`);
  }
}, 1500);

// ---- Browser tab: check twice a minute while the page is open ----
const shown = new Set();
function checkWeb() {
  if (!enabled()) return;
  const now = Date.now();
  // Look a minute back so nothing slips between two checks.
  for (const r of upcomingReminders(new Date(now - 60000), 1, 40)) {
    if (r.at.getTime() > now || shown.has(r.key)) continue;
    shown.add(r.key);
    toast(`${r.title} · ${r.body}`, { ms: 9000 });
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(r.title, { body: r.body });
    } catch { /* some browsers only allow notifications from a service worker */ }
  }
}

/**
 * Turn reminders on or off, asking for permission the first time.
 * Returns whether they are now on.
 */
export async function setReminders(on) {
  if (on) {
    try {
      if (isNative()) {
        const notifications = await plugin();
        let status = await notifications.checkPermissions();
        if (status.display !== 'granted') status = await notifications.requestPermissions();
        if (status.display !== 'granted') { toast('Notifications are switched off for this app in the system settings.'); on = false; }
      } else if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        await Notification.requestPermission();
      }
    } catch (e: any) {
      console.warn(`Reminders: ${e?.message || e}`);
    }
  }
  store.data.settings.reminders = !!on;
  store.commit('settings');
  if (isNative()) syncNative();
  return !!on;
}

/** What turning reminders on will do here, in words for the settings screen. */
export function remindersNote() {
  if (isNative()) return 'A notification when a focus session ends, for timed tasks and for events whose calendar has reminders on, plus optional phone-calendar events.';
  return 'Shown while this tab is open. A web page cannot wake itself, so for reminders that arrive any time use the Android app.';
}

export function initReminders() {
  if (isNative()) {
    store.on(() => syncNative());
    timer.on((type) => { if (type !== 'tick') void syncTimer(); });
    syncNative();
    void syncTimer();
  } else {
    setInterval(checkWeb, 30000);
  }
}
