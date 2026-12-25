# AGENTS.md — working on Meridian

Meridian is a **100% offline** productivity app: tasks, day planner, multiple
calendars, notes, habits and a focus timer in one app, running unchanged as a web
page and as an Android app (Capacitor 8). There is no backend, no account, no
telemetry and no external request. Read this before changing code.

## Architecture & folder map

| Path | What lives there |
|---|---|
| `index.html`, `css/style.css` | Web entry and the one stylesheet; `html[data-theme]` switches light/dark |
| `src/main.ts` | Boot, keyboard shortcuts, help overlay, chime, timer notifications |
| `src/core/` | Pure state and rules, **no DOM** — runs headless in Node tests |
| `src/core/store.ts` | The single `meridian.v1` localStorage document, `blank()`, `normalize()`, `store.commit(source)`, `touch()`, `replace()`, `export()` |
| `src/core/model.ts` | Tasks/lists/repeats, **calendars & events**, per-calendar reminder leads, habits/streaks, XP/levels, `upcomingReminders()` |
| `src/core/quickadd.ts` | Natural-language quick-add parsing |
| `src/core/timer.ts` | Focus session state machine |
| `src/core/vault.ts` | Locked notes: AES-GCM with PBKDF2-derived key |
| `src/core/seed.ts` | Sample content and `index.html?demo` workspace |
| `src/core/calexport.ts` | Pure phone-calendar diff: `exportRows()`, `exportRowsFor()`, `planExport()`, `rrule()`, `sameRow()` |
| `src/core/ical.ts` | Pure `.ics` (RFC 5545) and Meridian calendar `.json` export/import, `importIntoCalendar()` |
| `src/ui/` | `shell.ts` router/nav, `parts.ts` shared rows and task/event editors, `calendars.ts` calendar filter/manager and export/import dialogs, `overlay.ts`, `palette.ts` search, `icons.ts` inline SVG |
| `src/views/` | One module per screen: `today.ts`, `tasks.ts`, `calendar.ts` (month/week), `notes.ts`, `habits.ts`, `focus.ts`, `progress.ts`, `settings.ts` |
| `src/platform/` | `Device.ts` (`isNative()`), `Native.ts` (back button, share sheet), `Reminders.ts` (local notifications for tasks, events, system calendars and focus timer completion), `CalendarExport.ts` (per-calendar phone export & system calendar reads), `CalendarFiles.ts` (local file download/share/pick), `RepositoryLink.ts` (single allowlisted user-initiated source link) |
| `android/` | Capacitor project (`io.github.friendlyuser.meridian`, targetSdk 36). Native `CalendarExportPlugin.java` and `AboutPlugin.java` sit beside `MainActivity.java` |
| `tests/` | `node --test` headless suites for core rules, calendar export, vault, timer, store safety and lint |
| `tools/` | `lint.ts`, `android/release.sh`, `android/publish-play.ts`, icon and store-screenshot scripts |
| `docs/ANDROID.md`, `docs/RELEASE.md`, `store/android/` | Phone checklist, release pattern and Play listing assets |
| `.github/` | `workflows/` (`ci.yml`, `release.yml`, `android.yml`, `pages.yml`), `dependabot.yml`, issue/PR templates |

### Data model (one JSON document)
`store.data` holds `settings`, `profile`, `lists`, `calendars`, `tasks`,
`events`, `notes`, `habits`, `sessions`, `ui`, `seeded`.
Events carry `calendarId` (default `personal`) and `reminder` (minutes before,
`-1` = off, `null` = calendar default). Calendars carry `color`, `visible`,
`reminders` and `lead`. `settings.calendarExports` maps each Meridian calendar
id (and `'tasks'`) to its phone calendar; `settings.systemCalendars` and
`settings.systemNotifications` control optional system-calendar notifications.

## Commands (from a fresh checkout)

```bash
npm ci              # install dependencies (npm install also works)
npm run lint        # offline/no-network rules (tools/lint.ts)
npm run typecheck   # tsc over all src/, tests/ and tools/ TypeScript (no output emitted)
npm test            # node --test headless unit/integration tests
npm run build       # production web bundle in dist/
npm run check       # all four checks in order
npm run dev         # dev server on http://localhost:8770
npm run preview     # serve dist/ on http://localhost:8771
```

Android (no Android SDK needed locally; GitHub Actions compiles):

```bash
npx cap sync android    # after changing plugins or capacitor.config.json
tools/android/release.sh [version]   # in WSL: build on GitHub, sign with the upload key
```

`tools/android/release.sh` expects the commit to be pushed to `origin/main`.
The upload key lives outside this repository in
`C:\Users\david\.android-keys\` (Windows) and `~/.android-release/` (WSL).
**Never commit, print or copy key material into the repository.** Tag pushes run
`.github/workflows/release.yml` to build and sign with repository secrets and
optionally publish to Google Play; see `docs/RELEASE.md` for setup and track promotion
and `docs/ANDROID.md` for the on-device testing checklist.

## Invariants — never break these

1. **100% offline.** No `fetch`, `XMLHttpRequest`, `WebSocket`, telemetry,
   CDN assets or external URLs in app code. `npm run lint` enforces this; the
   only exception is the single exact literal `https://github.com/FriendlyUser/meridian`
   in `src/platform/RepositoryLink.ts`, which is opened in the device's browser
   only when the person taps *Open repository* in Settings (via the native
   `About` plugin on Android, `window.open` on web) — Meridian makes no request.
   Capacitor plugins may talk only to local Android providers (Calendar Provider,
   LocalNotifications, Filesystem, Share) or hand that one URL to Android's
   `ACTION_VIEW`. If a phone calendar is a Google
   calendar, Android's own sync moves the rows — Meridian contacts nothing.
2. **Locked notes stay encrypted at rest.** `core/vault.ts` seals them with
   AES-GCM using a PBKDF2-derived key. The passcode is never stored, never logged
   and cannot be recovered; unsealed plaintext is never written to `localStorage`.
   The in-memory key is cleared on pause, hidden tab, 15 minutes idle and
   restore/erase. Android has `allowBackup="false"`: no cloud backup of plaintext.
3. **Backups stay backward compatible.** `meridian.v1` is the single storage key.
   `normalize()` must upgrade old workspaces safely (missing `calendars`, missing
   `calendarId`, legacy `settings.calendarExport` → `calendarExports.personal`),
   and `store.replace()` must reject files that are not Meridian backups. Never
   ship a migration that drops a user's tasks, notes, events or habits.
4. **Phone calendar sync is one-way, with Meridian as source.** Every exported
   row ends its description with `From Meridian (meridian:e:<id>)` or
   `(meridian:t:<id>)`. That reference survives Google sync and is the only way
   Meridian recognises its rows. Never change or delete a row without it, and
   never remove rows belonging to a different Meridian calendar mapping.
5. **Per-device data.** No accounts, no cloud sync, no shared server. Clearing
   app/browser storage erases data, so backups must keep working. Calendar
   `.ics`/`.json` files are written and read locally (download/share/file chooser)
   and never uploaded. CSP (`index.html`), `server.allowNavigation: []`
   (`capacitor.config.json`) and `tools/lint.ts` are defence-in-depth against
   network access; never weaken them.

## Coding conventions

- TypeScript ES modules, no framework; Node runs the `.ts` source directly and Vite bundles it.
- Put business rules in `src/core/` with no DOM so `npm test` can pin them down;
  keep Capacitor imports inside `src/platform/` and behind `isNative()`.
- Use the shared interfaces in `src/core/types.ts` and type exported functions/structures: `tsconfig.json` uses
  `noEmit` with strict function/catch checks, so `npm run typecheck` catches mistakes.
- Escape every piece of user text with `esc()` before putting it in HTML.
- Mutate `store.data` then call `store.commit(source)` with the view's name so
  other views refresh without redrawing the one being edited; use `store.touch()`
  for UI-only state such as scroll/open tabs.
- Use the CSS custom properties in `css/style.css` (`--c-*` for the six
  identity colours, `--surface`, `--ink`, `--accent`) so light and dark both work.
- Keep `index.html` free of external assets; inline icons in `src/ui/icons.ts`.

## Testing & PR expectations

- Run `npm run check` (lint, typecheck, tests, build) before opening a PR.
  `.github/workflows/ci.yml` runs the same four steps on every pull request and
  must pass before merge.
- Add or update headless tests in `tests/**/*.test.ts` for any new rule
  (quick-add, repeats, calendars, reminders, habits, XP, phone-calendar export diff,
  ICS/JSON calendar round-trip).
  Tests use Node's built-in runner; reset state with `store.data = blank()`.
- Test UI changes in both light and dark themes and at desktop and phone widths;
  the demo workspace (`index.html?demo`) gives populated screens without saving.
- Check Android-specific changes against `docs/ANDROID.md`; native behaviour
  cannot be compiled on Windows, so describe what you changed and how to verify it.
