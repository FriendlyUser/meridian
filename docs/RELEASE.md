# Meridian release pattern (Google Play)

Meridian ships as one Android App Bundle (`.aab`) built from the same `dist/` as the
web app. Everything below keeps the **upload key outside the repository** and the
app **100% offline** (CI tooling talks to Google APIs; the app never does).

## Can it be automated?

**Yes — signing and publishing can both be automated.** Two levels, one workflow:

| Level | What is automatic | What is still manual |
|---|---|---|
| **Signed release (default)** | Checks, web build, Capacitor sync, Gradle build, upload-key signing and verification, artifact upload | Download the signed `.aab` from the artifact and upload it in Play Console |
| **Full Play upload** | Everything above **plus** publishing to an internal/alpha/beta/production track through the Google Play Developer API | One-time Play Console + service account setup |

The only thing that cannot be automated away is the **first** upload: Play App
Signing and the app's package name are fixed by it, and a service account must be
linked in Play Console before the API will accept releases.

## Versioning

- `versionName`: the tag without `v` (e.g. tag `v1.1.1` → `1.1.1`), or `package.json`
  `version` when triggered manually.
- `versionCode`: UTC date and hour `YYMMDDHH` by default, or an explicit positive
  integer. Google Play only accepts a **strictly higher** `versionCode` than every
  previous upload, and never accepts a reused one.
- The signed `.aab` **must use the same upload key as the last Play release**. This
  project uses the shared kit upload key (`meridian-upload-keystore.p12`, alias
  `upload`), stored at `C:\Users\david\.android-keys\` on Windows and
  `~/.android-release/` in WSL. Rotating it requires Play Console support.

## One-time setup

1. **First release in Play Console**: create the app `io.github.friendlyuser.meridian`,
   upload the first signed AAB manually and accept Play App Signing. Fill in the
   listing from `store/android/` and the App content forms.
2. **Play Developer API service account** (needed for automatic upload):
   - Google Cloud Console → enable **Google Play Android Developer API**.
   - Create a service account, create a JSON key, save it **outside** this repo.
   - Play Console → Users & permissions → invite the service account email with
     **Release manager** (or App editing) access, and tick **API access**.
   - Upload at least one release manually before the API will list/edit the app.
3. **GitHub repository secrets** (Settings → Secrets and variables → Actions):

   | Secret | How to set it from WSL (values are piped, never printed) |
   |---|---|
   | `ANDROID_KEYSTORE_BASE64` | `base64 -w0 ~/.android-release/upload-keystore.p12 \| gh secret set ANDROID_KEYSTORE_BASE64 --repo FriendlyUser/meridian` |
   | `ANDROID_KEYSTORE_PASSWORD` | `gh secret set ANDROID_KEYSTORE_PASSWORD --repo FriendlyUser/meridian < ~/.android-release/upload-keystore.pass` |
   | `ANDROID_KEY_ALIAS` | optional, defaults to `upload` |
   | `PLAY_SERVICE_ACCOUNT_JSON` | `gh secret set PLAY_SERVICE_ACCOUNT_JSON --repo FriendlyUser/meridian < /path/to/service-account.json` |

   Omit `PLAY_SERVICE_ACCOUNT_JSON` to stay on the signed-release level; the
   workflow still succeeds and attaches the signed AAB.

## Cutting a release

**Tag push** (automatic → `internal` track):

```bash
git tag v1.1.1 && git push origin v1.1.1
```

**Manual dispatch** (choose track and optional staged rollout):
Actions → **Android release** → Run workflow → pick `version_name`, `version_code`,
`track` (`internal`, `alpha`, `beta`, `production`) and `rollout` (`1` = 100%, e.g. `0.1` = 10%).

**From WSL, with the local upload key** (keeps signing on this machine):

```bash
tools/android/release.sh 1.1.1                      # signed AAB in release/android/
tools/android/release.sh 1.1.1 --publish internal   # also upload via Play API
tools/android/release.sh 1.1.1 --publish production --rollout 0.1
```

For `--publish`, provide `PLAY_SERVICE_ACCOUNT_FILE=/path/to/service-account.json`
or `GOOGLE_APPLICATION_CREDENTIALS` in the environment.

`tools/android/release.sh` requires a clean tree whose HEAD matches `origin/main`;
`.github/workflows/release.yml` builds from the tag or selected branch on GitHub.

## Promotion pattern

1. `internal` — every tag push lands here first; install the debug APK from the
   artifact or the Play testing link and work through `docs/ANDROID.md`'s checklist.
2. `alpha` / `beta` — dispatch **Android release** with the same `versionName` and a
   new `versionCode` (or promote the existing release in Play Console without a new
   build).
3. `production` — dispatch with `rollout: 0.1`, watch crash reports and ratings,
   then raise the rollout to `1` (in Play Console or by promoting the release).
4. **Rollback**: Play will not lower or reuse a `versionCode`. Ship a new higher
   `versionCode` with the fix, or halt a staged rollout in Play Console.

## Files

| Path | Role |
|---|---|
| `.github/workflows/release.yml` | Tag/dispatch release: checks, build, sign, artifact, optional Play upload |
| `.github/workflows/android.yml` | On-demand unsigned bundle + debug APK (used by `tools/android/release.sh`) |
| `tools/android/release.sh` | Local helper: trigger GitHub build, sign with the local upload key, optional publish |
| `tools/android/publish-play.ts` | Zero-dependency Play Developer API uploader (RS256 JWT → edits API) |
| `docs/ANDROID.md` | Native behaviour and on-device test checklist |