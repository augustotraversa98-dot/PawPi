// runNudgeCleanup: the one entry point the app calls at start and on return. It runs the cleanup, reports the numbers, runs
// one at a time and never throws.
const mockClean = jest.fn();
jest.mock("@/utils/notifications", () => ({ cleanUpDuplicateNudges: (...a) => mockClean(...a) }));
const mockReport = jest.fn();
jest.mock("@/telemetry/nudgeCheck", () => ({ reportNudgeCheck: (...a) => mockReport(...a) }));

import { runNudgeCleanup } from "./nudgeCleanup";

const REPORT = { daily_before: 2, daily_after: 1, same_pending: 2, same_shown: 0, result: "ok" };

beforeEach(() => {
  jest.clearAllMocks();
  mockClean.mockResolvedValue(REPORT);
});

it("cleans up, then reports what it found", async () => {
  await expect(runNudgeCleanup()).resolves.toEqual(REPORT);
  expect(mockClean).toHaveBeenCalledTimes(1);
  expect(mockReport).toHaveBeenCalledWith(REPORT);
});

it("overlapping calls share one run", async () => {
  await Promise.all([runNudgeCleanup(), runNudgeCleanup(), runNudgeCleanup()]);
  expect(mockClean).toHaveBeenCalledTimes(1);
  await runNudgeCleanup();
  expect(mockClean).toHaveBeenCalledTimes(2);
});

it("never throws, even when the cleanup or the report does", async () => {
  mockClean.mockRejectedValueOnce(new Error("boom"));
  await expect(runNudgeCleanup()).resolves.toBeNull();
  mockReport.mockImplementationOnce(() => {
    throw new Error("no");
  });
  await expect(runNudgeCleanup()).resolves.toEqual(REPORT);
});
