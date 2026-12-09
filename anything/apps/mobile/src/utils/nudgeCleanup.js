// The one call the app makes to keep the daily nudge single: clean up duplicate repeating notifications, then report the
// numbers (anonymous, opt-out respected; see telemetry/nudgeCheck). One run at a time; never throws.

import { cleanUpDuplicateNudges } from "@/utils/notifications";
import { reportNudgeCheck } from "@/telemetry/nudgeCheck";

let inFlight = null;

export function runNudgeCleanup() {
  if (!inFlight) {
    inFlight = (async () => {
      try {
        const report = await cleanUpDuplicateNudges();
        try {
          reportNudgeCheck(report);
        } catch {
          // telemetry never breaks the cleanup
        }
        return report;
      } catch {
        return null;
      } finally {
        inFlight = null;
      }
    })();
  }
  return inFlight;
}
