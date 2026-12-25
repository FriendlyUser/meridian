# Contributing to Meridian

Meridian is a **100% offline** productivity app (web + Android/Capacitor). No
account, no server, no telemetry, and no cloud backup. Read [AGENTS.md](AGENTS.md)
for the full architecture map, data model and invariants before changing code.

## Set up

```bash
npm ci
npm run dev        # http://localhost:8770
npm run check      # lint, typecheck, node --test, vite build
```

Node 24+ is required to run the `.ts` source directly and the test suite; CI uses
Node 24. No other toolchain is needed for web work. For Android builds and
releases, see [docs/ANDROID.md](docs/ANDROID.md) and [docs/RELEASE.md](docs/RELEASE.md).

## Coding rules

- Plain TypeScript ES modules, no UI framework; Vite only serves and bundles.
- Business rules belong in `src/core/` with **no DOM** so `node --test` can cover
  them. Capacitor imports stay behind `isNative()` in `src/platform/`.
- Shared data shapes live in `src/core/types.ts`. Escape all user text with `esc()`.
- Call `store.commit(source)` after mutating `store.data`, `store.touch()` for
  UI-only state. Keep `meridian.v1` backups backward compatible (`normalize()`).
- The only external URL allowed in app code is the user-initiated repository link
  in `src/platform/RepositoryLink.ts`; never add another or any network API.
- Follow the accessibility basics: visible focus rings, ARIA labels on icon-only
  controls, ≥4.5:1 text contrast, 44px touch targets where practical.

## Pull requests

Every PR runs `.github/workflows/ci.yml` (lint, typecheck, unit tests, web build).
Use the PR template, add headless tests for new rules, and check light/dark and
phone layouts. Never commit signing keys, service-account JSON or personal data.

## Releases

Tag `v*` (e.g. `v1.1.2`) or dispatch **Android release** to build, sign and
publish straight to Google Play production. See [docs/RELEASE.md](docs/RELEASE.md).