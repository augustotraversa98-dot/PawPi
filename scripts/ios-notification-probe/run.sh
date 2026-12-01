#!/bin/bash
# Re-captures what a real iOS (Simulator) reports for scheduled and shown local notifications, with expo-notifications'
# own serializer. Writes pending.json and shown.json into the output folder. Creates and deletes its own simulator.
#
#   scripts/ios-notification-probe/run.sh [OUT_DIR]
#   scripts/ios-notification-probe/run.sh OUT_DIR --decide    also runs the app's real cleanUpDuplicateNudges over the pending list
#                                                              it just read, cancels exactly what it chose ON the Simulator, and
#                                                              writes after-cancel.json (what iOS says is left)
#
# Needs Xcode and `npm ci` in anything/apps/mobile. See README.md. Nothing here is part of the app.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
OUT="${1:-$HERE/out}"
SERIALIZER_DIR="${SERIALIZER_DIR:-$ROOT/anything/apps/mobile/node_modules/expo-notifications/ios/EXNotifications/Notifications}"
[ -f "$SERIALIZER_DIR/EXNotificationSerializer.m" ] || { echo "Run npm ci in anything/apps/mobile first (no $SERIALIZER_DIR)"; exit 1; }
WORK="$(mktemp -d)"; mkdir -p "$OUT" "$WORK/include/EXNotifications" "$WORK/Probe.app"
cp "$SERIALIZER_DIR/EXNotificationSerializer.h" "$WORK/include/EXNotifications/"
cp "$SERIALIZER_DIR/EXNotificationSerializer.m" "$HERE/main.m" "$WORK/"
cp "$HERE/Info.plist" "$WORK/Probe.app/"
( cd "$WORK" && xcrun -sdk iphonesimulator clang -arch arm64 -mios-simulator-version-min=16.0 -fobjc-arc -Iinclude \
    main.m EXNotificationSerializer.m -framework UIKit -framework Foundation -framework UserNotifications -framework CoreLocation \
    -o Probe.app/Probe && codesign -s - --force Probe.app >/dev/null )
RUNTIME="$(xcrun simctl list runtimes -j | python3 -I -c 'import json,sys; r=[x for x in json.load(sys.stdin)["runtimes"] if x["isAvailable"] and x["identifier"].startswith("com.apple.CoreSimulator.SimRuntime.iOS")]; print(r[-1]["identifier"])')"
TYPE="com.apple.CoreSimulator.SimDeviceType.iPhone-17"
UDID="$(xcrun simctl create "NotifProbe-$$" "$TYPE" "$RUNTIME")"
cleanup() { xcrun simctl shutdown "$UDID" >/dev/null 2>&1 || true; xcrun simctl delete "$UDID" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl install "$UDID" "$WORK/Probe.app"
run() { xcrun simctl launch --console-pty "$UDID" com.example.notifprobe "$@" 2>&1; }
json() { grep -E "^$1 " | head -1 | cut -d' ' -f2- | python3 -I -m json.tool --sort-keys; }
run seed > "$WORK/seed.txt";    json PENDING < "$WORK/seed.txt" > "$OUT/pending.json"
grep REPEATS_ARE_BOOLEANS "$WORK/seed.txt"
if [ "${2:-}" = "--decide" ]; then
  ( cd "$ROOT/anything/apps/mobile" && PROBE_PENDING="$OUT/pending.json" PROBE_CANCEL_OUT="$WORK/cancel-ids.txt" \
      npx jest src/utils/notifications.iosProbe.test.js 2>&1 | grep -E "REPORT|Tests:" )
  # shellcheck disable=SC2046
  run cancel $(cat "$WORK/cancel-ids.txt") > "$WORK/cancel.txt"; json PENDING < "$WORK/cancel.txt" > "$OUT/after-cancel.json"
  echo "Cancelled $(wc -l < "$WORK/cancel-ids.txt" | tr -d ' ') of $(python3 -I -c "import json;print(len(json.load(open('$OUT/pending.json'))))") pending; iOS says $(python3 -I -c "import json;print(len(json.load(open('$OUT/after-cancel.json'))))") are left (see after-cancel.json)"
fi
run deliver > "$WORK/deliver.txt"; json SHOWN < "$WORK/deliver.txt" > "$OUT/shown.json"
echo "Wrote $OUT/pending.json and $OUT/shown.json"
