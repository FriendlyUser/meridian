# Changelog

## 1.1.1 — 25 December 2026

Privacy, offline boundaries, accessibility and release automation:

- **Privacy & offline:** accurate Play privacy policy, `allowBackup="false"` (no
  Android cloud backup), CSP meta, `server.allowNavigation: []`, extended offline
  lint rules, vault auto-lock on pause/hidden/idle/restore, 6-character minimum
  passcode with failed-attempt backoff, corrupted-save recovery, strict backup
  validation, share-cancel handling, cached share-file deletion, no plaintext
  clipboard fallback, diff-based reminders with 3-day system-calendar lookahead.
- **Accessibility & mobile:** modal focus trap and inert background, search
  palette combobox ARIA, WCAG AA muted contrast, visible focus rings, readable
  phone calendar chips, tap-to-add events, larger touch targets, labelled visuals.
- **Guidance & repo:** live 5-step "Your progression" checklist and level guide,
  explicit erase/back-up confirmation, in-app link to the public GitHub
  repository (opens in the device browser only when tapped), contribution guide,
  issue/PR templates, Dependabot config.
- **Release:** automatic signed AAB and direct-to-production Google Play upload
  on `v*` tags (`docs/RELEASE.md`).

## 1.1.0 — 25 December 2026

- Multiple colour-coded Meridian calendars, month/week views, calendar filter
  strip and manager, per-calendar and per-event reminder leads.
- Android: per-calendar phone calendar mappings (including Tasks), optional
  phone-calendar notifications, and local notification when the focus timer ends.
- Local `.ics` and Meridian `.json` calendar export/reimport with id-based dedupe.
- Full TypeScript port, `AGENTS.md`, CI checks on every PR, Dependabot fixes.