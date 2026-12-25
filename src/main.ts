// Meridian: notes, tasks, calendar, habits and a focus timer in one place, kept
// entirely on this device. This file starts everything and owns the keyboard.

import { store } from './core/store.ts';
import { lockVault, resetVault, vaultOpen } from './core/vault.ts';
import { seed, demo } from './core/seed.ts';
import { timer, MODES, clockText } from './core/timer.ts';
import { fmtDuration } from './core/util.ts';
import { addNote } from './core/model.ts';
import { initShell, go, currentView, VIEWS } from './ui/shell.ts';
import { installTooltips, closeTop, hasOverlay, toast, openModal } from './ui/overlay.ts';
import { openPalette, setPaletteActions } from './ui/palette.ts';
import { openEventEditor } from './ui/parts.ts';
import { openSettings, initTheme, toggleTheme } from './views/settings.ts';
import { openCalendarManager, openCalendarExport, openCalendarImport } from './ui/calendars.ts';
import { initNative } from './platform/Native.ts';
import { initReminders } from './platform/Reminders.ts';

const SHORTCUTS = [
  ['Ctrl K  or  /', 'Search everything, or add a task'],
  ['N', 'New item on the current screen'],
  ['G then T', 'Go to Today'],
  ['G then K', 'Go to Tasks'],
  ['G then C', 'Go to Calendar'],
  ['G then N', 'Go to Notes'],
  ['G then H', 'Go to Habits'],
  ['G then F', 'Go to Focus'],
  ['G then P', 'Go to Progress'],
  ['Space', 'Start or pause the timer (on Focus)'],
  ['Esc', 'Close what is open'],
  ['?', 'This list'],
];

function openHelp() {
  openModal({
    title: 'Keyboard shortcuts',
    className: 'narrow',
    body: `<div class="help-keys">${SHORTCUTS.map(([keys, what]) => `<span class="kbd">${keys}</span><span>${what}</span>`).join('')}</div>`,
  });
}

/** A short two-note chime, made on the spot so there is no sound file to ship. */
function chime() {
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx();
    [[660, 0], [880, 0.18]].forEach(([freq, at]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.5);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + at);
      osc.stop(ctx.currentTime + at + 0.55);
    });
    setTimeout(() => ctx.close(), 1200);
  } catch { /* no audio here; the toast still says it */ }
}

const IDLE_MS = 15 * 60 * 1000;

/** Make an unreadable saved workspace impossible to miss, without overwriting it. */
function showCorruptNotice() {
  const banner = document.createElement('div');
  banner.setAttribute('role', 'alert');
  banner.style.cssText = 'position:fixed;left:12px;right:12px;top:12px;z-index:9999;max-width:680px;margin:0 auto;padding:14px 16px;border-radius:12px;background:#8a2c0c;color:#fff;box-shadow:0 8px 30px rgba(0,0,0,.3);font:600 14px/1.5 system-ui,sans-serif';
  banner.textContent = 'Saved data could not be read. The original was preserved (meridian.v1.corrupt) and was not overwritten. Restore a backup from Settings if you have one.';
  document.body.append(banner);
  toast('Saved data could not be read; the original was preserved.', { ms: 15000 });
}

function boot() {
  // index.html?demo shows a made-up, lived-in workspace without reading or saving
  // anything real. tools/android/store-shots.sh takes the store pictures from it.
  const params = new URLSearchParams(location.search);
  const isDemo = params.has('demo');
  let firstRun = false;
  if (isDemo) {
    store.startDemo();
    demo(params);
  } else {
    const loaded = store.load();
    if (store.corrupt) {
      // Show this before any sample content is written; the raw string is already preserved.
      showCorruptNotice();
    } else {
      firstRun = !loaded && !store.data.seeded;
      if (firstRun) {
        seed();
        store.commit('boot');
      }
    }
  }
  initTheme();
  installTooltips();

  setPaletteActions([
    ...VIEWS.map((v) => ({ icon: v.icon, label: `Go to ${v.label}`, keys: `G ${v.key.toUpperCase()}`, run: () => go(v.id) })),
    { icon: 'notes', label: 'New note', run: () => { const n = addNote(); store.commit('palette'); go('notes', n.id); } },
    { icon: 'calendar', label: 'New event', run: () => openEventEditor(null, {}) },
    { icon: 'calendar', label: 'Manage calendars', run: () => openCalendarManager() },
    { icon: 'download', label: 'Export a calendar file', run: () => openCalendarExport() },
    { icon: 'upload', label: 'Import a calendar file', run: () => openCalendarImport() },
    { icon: 'play', label: 'Start a focus session', run: () => { go('focus'); timer.start(); } },
    { icon: 'moon', label: 'Switch between light and dark', run: toggleTheme },
    { icon: 'settings', label: 'Settings and backup', run: openSettings },
    { icon: 'help', label: 'Keyboard shortcuts', keys: '?', run: openHelp },
  ]);

  initShell();
  if (firstRun) {
    toast('A few sample items were added to look around with.', { action: 'Start empty', onAction: () => store.reset(), ms: 12000 });
  }

  // Buttons any screen can carry: search and settings.
  document.addEventListener('click', (e) => {
    const act = ((e.target as Element).closest?.('[data-act]') as HTMLElement|null)?.dataset.act;
    if (act === 'search') openPalette();
    else if (act === 'settings') openSettings();
  });

  // ---- Keyboard ----
  let awaitingGo = 0;
  document.addEventListener('keydown', (e) => {
    const target = (e.target as HTMLElement);
    const typing = target.matches?.('input, textarea, select, [contenteditable="true"]');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
    if (e.key === 'Escape') { if (closeTop()) e.preventDefault(); else if (typing) target.blur(); return; }
    if (typing || hasOverlay() || e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (awaitingGo && Date.now() - awaitingGo < 1500) {
      awaitingGo = 0;
      const view = VIEWS.find((v) => v.key === key);
      if (view) { e.preventDefault(); go(view.id); }
      return;
    }
    if (key === 'g') { awaitingGo = Date.now(); return; }
    if (key === '/') { e.preventDefault(); openPalette(); return; }
    if (e.key === '?') { openHelp(); return; }
    if (key === 'n') { e.preventDefault(); currentView()?.api?.create?.(); return; }
    if (key === ' ' && currentView()?.id === 'focus' && !target.matches?.('button, a')) {
      e.preventDefault();
      if (timer.state.running) timer.pause(); else timer.start();
    }
  });

  // ---- Focus timer: tick, announce, and show the countdown in the tab title ----
  setInterval(() => timer.tick(), 500);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) timer.tick(); });
  let baseTitle = document.title;
  timer.on((type, detail) => {
    if (type === 'tick') {
      if (!/^\d\d:\d\d/.test(document.title)) baseTitle = document.title;
      document.title = `${clockText()} · ${MODES[timer.state.mode]}`;
    } else if (/^\d\d:\d\d/.test(document.title)) document.title = baseTitle;
    if (type !== 'finish') return;
    if (store.data.settings.focus.sound && !detail.late) chime();
    const minutes = store.data.settings.focus.work;
    const text = detail.mode === 'work'
      ? `${fmtDuration(minutes)} of focus done${detail.session?.label ? ` on “${detail.session.label}”` : ''}. Time for a break.`
      : 'Break over. Ready for the next one?';
    toast(text, { ms: 7000 });
    try {
      if (document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification('Meridian', { body: text });
    } catch { /* not available here */ }
  });
  window.addEventListener('hashchange', () => { baseTitle = document.title; });

  store.on((source) => {
    if (source === 'replace') resetVault();
    else if (source === 'storage-failed') toast('Could not save: this device’s storage is full or switched off. Back up from Settings.', { ms: 9000 });
  });

  // ---- Privacy: seal locked notes when the tab is hidden or left idle ----
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { store.flush(); lockVault(); }
  });
  let idleTimer: ReturnType<typeof setTimeout>;
  const resetIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (vaultOpen()) {
        lockVault();
        toast('Locked notes were sealed after 15 minutes of inactivity.');
      }
    }, IDLE_MS);
  };
  document.addEventListener('pointerdown', resetIdle, { passive: true });
  document.addEventListener('keydown', resetIdle);
  resetIdle();

  initNative();
  initReminders();
}

boot();
