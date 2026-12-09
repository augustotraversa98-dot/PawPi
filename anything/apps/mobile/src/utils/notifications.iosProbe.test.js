// Decider for scripts/ios-notification-probe/run.sh --decide. SKIPPED unless PROBE_PENDING is set, so it is inert in CI.
// It runs the real cleanUpDuplicateNudges over what a real iOS Simulator reported and writes the identifiers it cancelled
// to PROBE_CANCEL_OUT, so the script can cancel exactly those on the Simulator and show what is left.
const mockState = { pending: [], cancelled: [] };
jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  getAllScheduledNotificationsAsync: jest.fn(async () => mockState.pending.map((r) => ({ ...r }))),
  getPresentedNotificationsAsync: jest.fn(async () => []),
  cancelScheduledNotificationAsync: jest.fn(async (id) => {
    mockState.cancelled.push(id);
    mockState.pending = mockState.pending.filter((r) => r.identifier !== id);
  }),
  scheduleNotificationAsync: jest.fn(),
  AndroidNotificationPriority: { HIGH: "high", DEFAULT: "default" },
  SchedulableTriggerInputTypes: { DATE: "date", DAILY: "daily" },
}));

import fs from "fs";
import { cleanUpDuplicateNudges } from "./notifications";

const probe = process.env.PROBE_PENDING ? describe : describe.skip;

probe("cleanUpDuplicateNudges on a real iOS Simulator's pending list", () => {
  it("writes the identifiers it cancels", async () => {
    mockState.pending = JSON.parse(fs.readFileSync(process.env.PROBE_PENDING, "utf8"));
    const report = await cleanUpDuplicateNudges();
    fs.writeFileSync(process.env.PROBE_CANCEL_OUT, mockState.cancelled.join("\n") + "\n");
    // eslint-disable-next-line no-console
    console.log("REPORT " + JSON.stringify(report));
    expect(report.result).toBe("ok");
  });
});
