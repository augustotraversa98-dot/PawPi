// TestFlight 1.0.7, item 2.4: a med stays in the bell after it is given / skipped / snoozed, with its new status, and a
// given dose offers "Add a note" (item 2.2).
jest.mock("expo-notifications", () => ({
  addNotificationReceivedListener: () => ({ remove: jest.fn() }),
  getPresentedNotificationsAsync: async () => [],
}));

import useSocialPetStore, { keptReminderRows } from "@/store/socialPetStore";
import {
  recordReminderPush,
  markReminderOutcome,
  reminderRowStatusLine,
  canAddNoteFromRow,
  reminderNoteRoute,
  REMINDER_OUTCOMES,
} from "./reminderBell";

const push = (reminderId) => ({
  date: Date.parse("2026-12-08T22:52:00.000Z"),
  request: {
    identifier: reminderId,
    content: {
      title: "💊 Mango · Ibuprofeno",
      body: "",
      data: {
        reminderId,
        petId: 12,
        type: "medical_care",
        routineId: "16",
        medicalCareItemId: "med1",
        scheduledAt: "2026-12-08T22:52:00.000Z",
      },
    },
  },
});
const t = (key, vars) => `${key}${vars?.time ? `|${vars.time}` : ""}`;
const rows = () => useSocialPetStore.getState().notifications;

beforeEach(() => {
  useSocialPetStore.setState({ notifications: [], unreadNotificationCount: 0 });
});

test("the row carries the dose and keeps its place after it is given, with the new status", () => {
  recordReminderPush(push("r1"));
  expect(rows()[0]).toMatchObject({ routineId: "16", medicalCareItemId: "med1", status: null });
  markReminderOutcome("r1", REMINDER_OUTCOMES.GIVEN, { at: new Date("2026-12-08T22:53:00.000Z") });
  expect(rows()).toHaveLength(1);
  expect(rows()[0].status).toBe("given");
  expect(rows()[0].read).toBe(true);
  expect(useSocialPetStore.getState().unreadNotificationCount).toBe(0);
  expect(reminderRowStatusLine(rows()[0], t)).toMatch(/^notifications\.reminderStatus\.given\|/);
  expect(canAddNoteFromRow(rows()[0])).toBe(true);
  expect(reminderNoteRoute(rows()[0])).toEqual({
    pathname: "/(tabs)/health",
    params: { section: "today", reminderId: "r1", note: "1", petId: "12" },
  });
});

test("skipped and snoozed show their status; neither offers a note; a snooze keeps the row unread", () => {
  recordReminderPush(push("r2"));
  markReminderOutcome("r2", REMINDER_OUTCOMES.SNOOZED, { snoozedUntil: new Date("2026-12-08T23:07:00.000Z") });
  expect(rows()[0].status).toBe("snoozed");
  expect(rows()[0].read).toBe(false);
  expect(reminderRowStatusLine(rows()[0], t)).toMatch(/snoozed\|/);
  expect(canAddNoteFromRow(rows()[0])).toBe(false);
  markReminderOutcome("r2", REMINDER_OUTCOMES.SKIPPED);
  expect(rows()[0].status).toBe("skipped");
  expect(canAddNoteFromRow(rows()[0])).toBe(false);
});

test("a note keeps the given status and marks that a note exists", () => {
  recordReminderPush(push("r3"));
  markReminderOutcome("r3", REMINDER_OUTCOMES.GIVEN);
  markReminderOutcome("r3", REMINDER_OUTCOMES.NOTE);
  expect(rows()[0]).toMatchObject({ status: "given", hasNote: true });
});

test("a reminder that never rang has no row: nothing happens", () => {
  markReminderOutcome("nope", REMINDER_OUTCOMES.GIVEN);
  expect(rows()).toHaveLength(0);
});

test("only recent reminder rows are kept on the phone", () => {
  const now = Date.parse("2026-12-08T23:00:00.000Z");
  const kept = keptReminderRows(
    [
      { id: "a", reminderId: "r", timestamp: "2026-12-08T20:00:00.000Z" },
      { id: "b", timestamp: "2026-12-08T20:00:00.000Z" }, // a server row: read from the server, not stored
      { id: "c", reminderId: "r", timestamp: "2026-11-20T20:00:00.000Z" }, // too old
    ],
    now,
  );
  expect(kept.map((r) => r.id)).toEqual(["a"]);
});
