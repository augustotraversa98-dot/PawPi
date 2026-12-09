# iOS notification probe

A tiny throwaway iOS app (Simulator only, never shipped) that schedules sample local notifications and prints what iOS
reports back, using expo-notifications' **own** serializer. So the JSON is exactly what `getAllScheduledNotificationsAsync()` and
`getPresentedNotificationsAsync()` return to JavaScript on iOS.

It exists because the daily "come back" nudge was once duplicated and the cleanup code must recognise what iOS really reports
(a `calendar` trigger with `repeats: true` and `dateComponents.hour/minute`, `data: {}` when none was set), not what we assume.

```bash
scripts/ios-notification-probe/run.sh /tmp/probe-out       # needs Xcode and `npm ci` in anything/apps/mobile
```

- `pending.json`: the sample set (old-build daily copies, the current nudge, an unknown repeating pair, two same-named dogs'
  one-off reminders, a streak-save, a setup nudge). Copy it to `anything/apps/mobile/src/utils/__fixtures__/iosPending.json` to refresh the fixture
  the Jest tests read.
- `shown.json`: two repeating copies after they fired (copy to `iosShown.json`).
- `--decide` (second argument): runs the app's real `cleanUpDuplicateNudges` over the pending list it just read (through
  `src/utils/notifications.iosProbe.test.js`, which is skipped in CI), cancels exactly what it chose ON the Simulator and
  writes `after-cancel.json`: what iOS says is left.

The script makes its own Simulator device and deletes it when done. Date triggers come back as relative `seconds` (iOS stores
"seconds from when it was set"), so two one-off alarms for the same moment never look identical. That is why the duplicate
pass only looks at repeating notifications.
