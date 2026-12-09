// cleanUpDuplicateNudges: the pass that runs at every app start and return. It works on what a real iOS 26 simulator
// reported (utils/__fixtures__) and returns numbers only.
let mockPending = [];
let mockShown = [];
const mockCalls = [];
jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  getAllScheduledNotificationsAsync: jest.fn(async () => mockPending.map((r) => ({ ...r }))),
  getPresentedNotificationsAsync: jest.fn(async () => mockShown),
  cancelScheduledNotificationAsync: jest.fn(async (id) => {
    mockCalls.push(["cancel", id]);
    mockPending = mockPending.filter((r) => r.identifier !== id);
  }),
  scheduleNotificationAsync: jest.fn(async (req) => {
    mockCalls.push(["schedule", req.identifier]);
    return req.identifier;
  }),
  AndroidNotificationPriority: { HIGH: "high", DEFAULT: "default" },
  SchedulableTriggerInputTypes: { DATE: "date", DAILY: "daily" },
}));

import * as Notifications from "expo-notifications";
import AsyncStorage from "@react-native-async-storage/async-storage";
import pendingFixture from "./__fixtures__/iosPending.json";
import shownFixture from "./__fixtures__/iosShown.json";
import { cleanUpDuplicateNudges, ensureDailyReturnReminder, cancelDailyReturnReminder, DAILY_RETURN_IDENTIFIER } from "./notifications";

const NAMED = "A Mango le encantaría verte hoy 🐾";
const left = () => mockPending.map((r) => r.identifier);

beforeEach(async () => {
  jest.clearAllMocks();
  mockCalls.length = 0;
  await AsyncStorage.clear();
  mockPending = pendingFixture.map((r) => ({ ...r }));
  mockShown = shownFixture;
  Notifications.getAllScheduledNotificationsAsync.mockImplementation(async () => mockPending.map((r) => ({ ...r })));
  Notifications.getPresentedNotificationsAsync.mockImplementation(async () => mockShown);
});

describe("cleanUpDuplicateNudges on a phone shaped like the fixture", () => {
  it("leaves exactly one daily nudge and one of each other repeating notification", async () => {
    const report = await cleanUpDuplicateNudges();
    const dailyLeft = mockPending.filter((r) => r.content.title === "PawPi" && r.trigger.repeats);
    expect(dailyLeft.map((r) => r.identifier)).toEqual([DAILY_RETURN_IDENTIFIER]);
    expect(mockPending.filter((r) => r.content.title === "Stretch time")).toHaveLength(1);
    expect(report).toEqual({ daily_before: 4, daily_after: 1, same_pending: 3, same_shown: 2, result: "ok" });
  });

  it("never touches one-off reminders, a streak-save or a setup nudge", async () => {
    await cleanUpDuplicateNudges();
    expect(left()).toEqual(expect.arrayContaining(["reminder_1_m_2026-12-02", "reminder_2_m_2026-12-02"]));
    const kinds = mockPending.map((r) => r.content.data.category).filter(Boolean);
    expect(kinds.sort()).toEqual(["care", "streak"]);
  });

  it("keeps one legacy nudge when the fixed id is missing, and never schedules anything", async () => {
    mockPending = mockPending.filter((r) => r.identifier !== DAILY_RETURN_IDENTIFIER);
    const report = await cleanUpDuplicateNudges();
    expect(mockPending.filter((r) => r.content.title === "PawPi" && r.trigger.repeats)).toHaveLength(1);
    expect(report.daily_before).toBe(3);
    expect(report.daily_after).toBe(1);
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it("is a no-op on a clean phone", async () => {
    await cleanUpDuplicateNudges();
    mockCalls.length = 0;
    const report = await cleanUpDuplicateNudges();
    expect(mockCalls).toEqual([]);
    expect(report).toEqual({ daily_before: 1, daily_after: 1, same_pending: 1, same_shown: 2, result: "ok" });
  });

  it("reports numbers and one result word only: no text, no ids", async () => {
    const report = await cleanUpDuplicateNudges();
    for (const [key, value] of Object.entries(report)) {
      if (key === "result") expect(["ok", "list_failed", "shown_failed"]).toContain(value);
      else expect(Number.isInteger(value) && value >= 0).toBe(true);
    }
  });
});

describe("cleanUpDuplicateNudges when the phone does not answer", () => {
  it("a failed read of the pending list is reported, nothing is cancelled and nothing throws", async () => {
    Notifications.getAllScheduledNotificationsAsync.mockRejectedValue(new Error("native"));
    const report = await cleanUpDuplicateNudges();
    expect(report.result).toBe("list_failed");
    expect(mockCalls).toEqual([]);
  });

  it("a failed read of the shown list is reported, and the cleanup still happens", async () => {
    Notifications.getPresentedNotificationsAsync.mockRejectedValue(new Error("native"));
    const report = await cleanUpDuplicateNudges();
    expect(report.result).toBe("shown_failed");
    expect(report.same_shown).toBe(0);
    expect(mockPending.filter((r) => r.content.title === "PawPi" && r.trigger.repeats)).toHaveLength(1);
  });

  it("one failed cancel does not stop the others", async () => {
    Notifications.cancelScheduledNotificationAsync.mockImplementationOnce(async () => {
      throw new Error("boom");
    });
    await cleanUpDuplicateNudges();
    expect(mockCalls.filter(([k]) => k === "cancel").length).toBeGreaterThanOrEqual(2);
  });

  it("re-reads the phone after cancelling: a copy that cannot be removed shows in daily_after", async () => {
    Notifications.cancelScheduledNotificationAsync.mockImplementation(async () => {
      throw new Error("cannot");
    });
    const report = await cleanUpDuplicateNudges();
    expect(report.daily_before).toBe(4);
    expect(report.daily_after).toBe(4);
  });
});

describe("one thing at a time", () => {
  it("a cleanup asked for while the daily nudge is being scheduled waits for it", async () => {
    mockPending = [];
    let release;
    Notifications.getPermissionsAsync.mockImplementationOnce(() => new Promise((r) => (release = () => r({ status: "granted" }))));
    const ensure = ensureDailyReturnReminder(NAMED);
    const cleanup = cleanUpDuplicateNudges();
    await Promise.resolve();
    expect(Notifications.getAllScheduledNotificationsAsync).not.toHaveBeenCalled();
    release();
    await ensure;
    await cleanup;
    expect(mockCalls.findIndex(([k]) => k === "schedule")).toBeGreaterThanOrEqual(0);
    expect(Notifications.getAllScheduledNotificationsAsync).toHaveBeenCalled();
  });
});

describe("a phone call that never answers does not block the line", () => {
  afterEach(() => jest.useRealTimers());

  it("the sign-out cancel still runs after a cleanup whose read never comes back", async () => {
    jest.useFakeTimers();
    Notifications.getAllScheduledNotificationsAsync.mockImplementationOnce(() => new Promise(() => {}));
    const cleanup = cleanUpDuplicateNudges();
    const cancel = cancelDailyReturnReminder();
    let cancelled = false;
    cancel.then(() => (cancelled = true));
    await jest.advanceTimersByTimeAsync(1000);
    expect(cancelled).toBe(false); // still waiting its turn
    await jest.advanceTimersByTimeAsync(20000);
    await expect(cleanup).resolves.toMatchObject({ result: "list_failed" });
    expect(cancelled).toBe(true);
  });
});
