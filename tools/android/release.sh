#!/bin/bash
# Usage: tools/android/release.sh [version-name] [--publish [track]] [--rollout <0..1>]
#   e.g. tools/android/release.sh 1.1.1
#        tools/android/release.sh 1.1.1 --publish internal
#        tools/android/release.sh 1.1.1 --publish production --rollout 0.1
#
# 1. GitHub Actions (.github/workflows/android.yml) builds an unsigned bundle.
# 2. The shared signing kit downloads it and signs it with the upload key, which
#    never leaves this machine (C:\Users\david\.android-keys\ / ~/.android-release/).
# 3. With --publish, tools/android/publish-play.ts uploads the signed AAB to
#    Google Play via the Play Developer API using a service account key kept
#    outside this repository (PLAY_SERVICE_ACCOUNT_FILE or
#    GOOGLE_APPLICATION_CREDENTIALS). Without --publish, upload the AAB in
#    Play Console by hand.
#
# For fully automatic releases on a tag push, see .github/workflows/release.yml
# and docs/RELEASE.md.
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
KIT="${ANDROID_RELEASE_KIT:-/home/david/claude_space/android-release}"
[[ -x "$KIT/build-from-github.sh" ]] || { echo "release.sh: the signing kit is not at $KIT (set ANDROID_RELEASE_KIT)" >&2; exit 1; }

VERSION=""
PUBLISH=""
TRACK="production"
ROLLOUT="1"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --publish)
      PUBLISH=1; shift
      if [[ $# -gt 0 && "$1" != --* ]]; then TRACK="$1"; shift; fi ;;
    --rollout)
      ROLLOUT="${2:-}"; shift 2 ;;
    -h|--help)
      sed -n '2,17p' "$0"; exit 0 ;;
    *)
      VERSION="$1"; shift ;;
  esac
done
[[ "$ROLLOUT" =~ ^0?\.[0-9]+$|^1$ ]] || { echo "release.sh: --rollout must be between 0 and 1" >&2; exit 1; }

"$KIT/build-from-github.sh" "$REPO" "$VERSION" || exit $?

if [[ -n "$PUBLISH" ]]; then
  INFO="$(find "$REPO/release/android" -name '*.txt' -type f | sort | tail -1)"
  [[ -f "$INFO" ]] || { echo "release.sh: no version.txt next to the signed bundle" >&2; exit 1; }
  VNAME="$(sed -n 's/^versionName=//p' "$INFO")"
  VCODE="$(sed -n 's/^versionCode=//p' "$INFO")"
  AAB="$REPO/release/android/meridian-$VNAME-$VCODE.aab"
  [[ -f "$AAB" ]] || { echo "release.sh: missing $AAB" >&2; exit 1; }
  NODE="$(command -v node || true)"
  [[ -n "$NODE" ]] || NODE="$(ls /mnt/c/Program\ Files/nodejs/node.exe 2>/dev/null | head -1 || true)"
  [[ -n "$NODE" ]] || { echo "release.sh: Node 24+ is needed to publish (publish-play.ts)" >&2; exit 1; }
  "$NODE" "$REPO/tools/android/publish-play.ts" "$AAB" "$VCODE" "$TRACK" --rollout "$ROLLOUT"
fi