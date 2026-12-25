# Meridian

Tasks, a day planner, a calendar, notes, habits and a focus timer in one app.
Everything is stored on the device it runs on. There is no account, no server
and no network request: the same build runs as a web page and as an Android app.

## What is in it

The feature set came from reading the Google Play productivity charts (November 2026)
and keeping the ideas that work with no backend:

| Screen | What it does | Borrowed from the idea in |
|---|---|---|
| **Today** | The day as a timeline of events and timed tasks with the free time between them, what is left to do, overdue items, and suggestions to pull in | Structured, Microsoft To Do's My Day |
| **Tasks** | Lists, steps, priorities, repeats and planned focus sessions; seen as a list, a board, or an urgent/important matrix | Todoist, TickTick, Trello |
| **Quick add** | Type `Submit report every friday 4pm #work !1` and the date, time, repeat, list and priority are read from the line | Todoist |
| **Calendar** | Several colour-coded calendars in a month or week view, calendar filters, per-calendar and per-event reminders, events and due tasks, a journal note per day, and local `.ics` / `.json` export & reimport | Google Calendar, ColorNote |
| **Notes** | Coloured notes and checklists, pinned and archived, linked with `[[Title]]`, and lockable with a passcode (AES-GCM, key from PBKDF2) | ColorNote, Google Keep |
| **Habits** | Daily, set-day and N-times-a-week habits with streaks, a strength score that forgives a missed day, and an 18-week history | Loop Habit Tracker |
| **Focus** | A session timer tied to a task; a plant grows as it runs and joins the day's garden when it ends | Focus To-Do, Forest |
| **Progress** | Points and levels for finished tasks, habits and focus time, with daily charts | Habitica |

Also: search and commands on `Ctrl K`, keyboard shortcuts (`?` lists them), light and
dark themes, reminders, and a backup file you can save and restore from Settings.
Settings → *About Meridian* has an *Open repository* link that opens the public
source repository in your browser only when tapped; the app makes no request itself. In the
Android app, Settings → *Phone calendars* connects each Meridian calendar (and Tasks) to
its own calendar on the phone; choose a Google calendar and Android's own sync takes them
to Google Calendar. You can also opt into notifications for events you made in the phone's
own calendars. In the Android app a local notification also arrives when a focus
session or break ends, even with the app in the background. Any calendar can also be exported to an `.ics` file (for other calendar apps) or a Meridian `.json` file and imported back into a new or existing calendar.

Left out on purpose because they need a server or belong to another kind of app:
sync, sharing, AI assistants, cloud storage, document scanning and office file editing.

## Run it

```bash
npm install
npm run dev        # http://localhost:8770
npm run lint       # syntax and offline checks (no network calls, no telemetry)
npm test           # headless tests for quick add, repeats, calendars, habits, levels, export
npm run typecheck  # tsc over the TypeScript source (nothing emitted)
npm run build      # bundle into dist/ for any static host
npm run check      # all four checks above
```

Every pull request runs the same four checks in `.github/workflows/ci.yml`. See
[AGENTS.md](AGENTS.md) for the repository map, data model and invariants for AI agents.

The app is TypeScript ES modules with no framework. Node runs the source directly
and Vite serves it in development and bundles it for release.

```
index.html, css/style.css
src/main.js            start-up and the keyboard
src/core/              data and rules, no DOM: store, model, quickadd, timer, vault, seed, calexport
src/ui/                shell and router, dialogs, shared parts, calendar manager, search, icons
src/views/             one file per screen
src/platform/          what differs inside the Android app: back button, sharing, reminders, phone calendars
tests/                 node --test
android/               the Capacitor project
tools/android/         release and icon scripts
```

## Where the data lives

One JSON document in the browser's (or the app's) `localStorage`, key `meridian.v1`.
Older backups without multiple calendars are upgraded automatically when loaded.
Settings → *Back up* writes it to a file and *Restore* reads one back. Clearing the
site's data, or the app's storage, erases it, so keep a backup.

Locked notes are stored only in sealed form. The passcode is never stored and cannot
be recovered.

## Android

The same build runs as an Android app (Capacitor). One command builds the Google Play
bundle on GitHub Actions and signs it locally with the shared upload key:

```bash
tools/android/release.sh
```

How that works, what a first release needs, and what has and has not been tested is in
[docs/ANDROID.md](docs/ANDROID.md). For automated signed releases and optional Google
Play publishing on a `v*` tag, see [docs/RELEASE.md](docs/RELEASE.md).

## Privacy at a glance

- No account, no server, no telemetry, no external assets; a Content-Security-Policy
  and `npm run lint` keep it that way.
- Locked notes are AES-GCM encrypted at rest (PBKDF2 key from your passcode); the
  key auto-locks when the app is backgrounded or idle.
- Android has `allowBackup="false"`: no Google cloud backup of your data.
- The only external link is Settings → *About Meridian* → *Open repository*, which
  opens this project in your device's browser only when you tap it.
- Read the full [Privacy Policy](public/privacy.html).

## Repository & contributing

| Document | What it covers |
|---|---|
| [AGENTS.md](AGENTS.md) | Architecture, commands, data model and invariants for coding agents |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Setup, coding rules and PR checklist |
| [CHANGELOG.md](CHANGELOG.md) | Release history |
| [docs/ANDROID.md](docs/ANDROID.md) | Native behaviour and on-device test checklist |
| [docs/RELEASE.md](docs/RELEASE.md) | Versioning, signing secrets and Google Play publishing |
| [public/privacy.html](public/privacy.html) | Privacy policy for web and Android |

Issues and pull requests are welcome — please use the templates in `.github/`.
