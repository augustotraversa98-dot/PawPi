#!/usr/bin/env bash
# Android screenshots for .github/workflows/android-screens.yml (runs inside the emulator step).
#   run.sh <apk> <output dir>
# Writes <out>/<en|es>/<flow>/**/*.png (plus maestro.log and, for a failed step, screen-hierarchy/) and <out>/notes.txt. A failed flow is noted and the next one still runs, so one
# broken screen never hides the rest; the script fails at the end if any flow failed.
set -u
APK="$1"
OUT="$2"
APP_ID="${APP_ID:-com.pawpi.app}"
FLOWS="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT/en" "$OUT/es"
NOTES="$OUT/notes.txt"
: > "$NOTES"
FAILED=0

note() { echo "- $*" | tee -a "$NOTES"; }

adb wait-for-device
adb install -r "$APK" || { note "APK install failed"; exit 1; }
# Android 13+ asks for notifications at first launch; grant it so the system dialog does not cover the screenshots.
adb shell pm grant "$APP_ID" android.permission.POST_NOTIFICATIONS || true
note "Device: $(adb shell getprop ro.product.model | tr -d '\r'), Android $(adb shell getprop ro.build.version.release | tr -d '\r'), gesture navigation"

set_locale() { # <bcp47 tag, e.g. es-AR>
  # The app reads the SYSTEM language (expo-localization), so a per-app locale is not enough: switch the emulator's own
  # language (google_apis images allow adb root) and restart the Android framework so every app picks it up.
  local current
  current="$(adb shell getprop persist.sys.locale | tr -d '\r')"
  if [ "$current" != "$1" ]; then
    adb root >/dev/null 2>&1 || true
    adb wait-for-device
    adb shell "setprop persist.sys.locale $1; setprop ctl.restart zygote"
    sleep 8
    adb wait-for-device
    for _ in $(seq 1 60); do
      adb shell pidof com.android.systemui >/dev/null 2>&1 && adb shell pm path android >/dev/null 2>&1 && break
      sleep 3
    done
    sleep 15
  fi
  note "Language $1 (system: $(adb shell getprop persist.sys.locale | tr -d '\r'))"
  adb shell am force-stop "$APP_ID" || true
}

run_flow() { # <lang> <flow> [maestro -e args...]
  # Maestro 2 writes takeScreenshot files (and, for a failed step, its screenshot and screen-hierarchy/) into the test
  # output dir, not the working directory: without --test-output-dir they stayed in ~/.maestro/tests and the artifact
  # came out empty. One folder per flow, so a failure always ships the evidence of why a selector did not match.
  local lang="$1" flow="$2"; shift 2
  local dest="$OUT/$lang/${flow%.yaml}"
  mkdir -p "$dest"
  maestro test --test-output-dir "$dest" --debug-output "$dest" "$@" "$FLOWS/$flow" \
    || { note "$lang: $flow FAILED (see $lang/${flow%.yaml}/ for the screenshots and screen-hierarchy)"; FAILED=1; }
}

# LOGIN is the Welcome button in that language: if the language switch did not take, the flow fails instead of
# quietly saving English screenshots in the es folder.
run_flow_lang() { # <lang> <flow> [more maestro args]
  local lang="$1" flow="$2"; shift 2
  if [ "$lang" = es ]; then run_flow es "$flow" -e "LOGIN=Iniciar sesión" "$@";
  else run_flow en "$flow" -e "LOGIN=Log in" "$@"; fi
}

for pair in "en en-US" "es es-AR"; do
  set -- $pair
  set_locale "$2"
  run_flow_lang "$1" signed-out.yaml
done

if [ -n "${PAWPI_QA_EMAIL:-}" ] && [ -n "${PAWPI_QA_PASSWORD:-}" ]; then
  set_locale en-US
  run_flow en sign-in.yaml -e "QA_EMAIL=$PAWPI_QA_EMAIL" -e "QA_PASSWORD=$PAWPI_QA_PASSWORD"
  for pair in "en en-US" "es es-AR"; do
    set -- $pair
    set_locale "$2"
    run_flow "$1" signed-in.yaml
  done
else
  note "Signed-in screens skipped: add the repository secrets PAWPI_QA_EMAIL and PAWPI_QA_PASSWORD (a QA test account)."
fi

exit $FAILED
