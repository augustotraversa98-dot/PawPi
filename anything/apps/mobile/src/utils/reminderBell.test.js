// TestFlight 1.0.7: a reminder push never showed in the bell.
const mockReceived = { current: null };
const mockPresented = jest.fn(async () => []);
jest.mock("expo-notifications", () => ({
  addNotificationReceivedListener: (cb) => {
    mockReceived.current = cb;
    return { remove: jest.fn() };
  },
  getPresentedNotificationsAsync: (...a) => mockPresented(...a),
}));

import useSocialPetStore from "@/store/socialPetStore";
import { reminderBellRow, recordReminderPush, registerReminderBellCapture } from "./reminderBell";

const push = (reminderId, extra = {}) => ({
  date: Date.parse("2026-12-06T12:00:00.000Z"),
  request: {
    identifier: reminderId ?? "server-1",
    content: {
      title: "Mango · Apoquel",
      body: "Time for Mango's dose",
      data: reminderId ? { reminderId, petId: 12, type: "medical_care", ...extra } : { type: "booking_confirmed" },
    },
  },
});

beforeEach(() => {
  useSocialPetStore.setState({ notifications: [], unreadNotificationCount: 0 });
  mockPresented.mockReset().mockResolvedValue([]);
});

describe("reminderBellRow", () => {
  test("a reminder push becomes a bell row the tap can route (reminderId + petId)", () => {
    const row = reminderBellRow(push("reminder_7_a"));
    expect(row).toMatchObject({
      id: "notif_reminder_7_a",
      reminderId: "reminder_7_a",
      petId: 12,
      type: "medical_care",
      title: "Mango · Apoquel",
      message: "Time for Mango's dose",
      timestamp: "2026-12-06T12:00:00.000Z",
      read: false,
    });
    expect(typeof row.actionLabel).toBe("string");
  });

  test("a server push is not a reminder row (the bell reads those from the API)", () => {
    expect(reminderBellRow(push(null))).toBeNull();
    expect(reminderBellRow(undefined)).toBeNull();
  });
});

describe("recordReminderPush", () => {
  test("one row per reminder, unread and counted in the badge", () => {
    recordReminderPush(push("reminder_7_a"));
    recordReminderPush(push("reminder_7_a"));
    const { notifications, unreadNotificationCount } = useSocialPetStore.getState();
    expect(notifications).toHaveLength(1);
    expect(unreadNotificationCount).toBe(1);
  });

  test("a tapped push is listed as read and never lifts the badge", () => {
    recordReminderPush(push("reminder_7_a"), { read: true });
    expect(useSocialPetStore.getState().notifications[0].read).toBe(true);
    expect(useSocialPetStore.getState().unreadNotificationCount).toBe(0);

    recordReminderPush(push("reminder_7_b"));
    recordReminderPush(push("reminder_7_b"), { read: true });
    expect(useSocialPetStore.getState().unreadNotificationCount).toBe(0);
  });
});

describe("registerReminderBellCapture", () => {
  test("records pushes shown while open and the ones still in the notification centre", async () => {
    mockPresented.mockResolvedValue([push("reminder_7_old"), push(null)]);
    registerReminderBellCapture();
    mockReceived.current(push("reminder_7_new"));
    await new Promise((r) => setTimeout(r, 0));
    const ids = useSocialPetStore.getState().notifications.map((n) => n.reminderId).sort();
    expect(ids).toEqual(["reminder_7_new", "reminder_7_old"]);
  });
});

describe("delivery time (iOS gives seconds, Android milliseconds)", () => {
  test("an iOS date in seconds is not read as January 1970", () => {
    const ms = Date.parse("2026-12-09T09:00:00.000Z");
    const row = reminderBellRow({ ...push("r-ios"), date: ms / 1000 });
    expect(row.timestamp).toBe("2026-12-09T09:00:00.000Z");
  });
  test("an Android date in milliseconds is kept", () => {
    const row = reminderBellRow(push("r-android"));
    expect(row.timestamp).toBe("2026-12-06T12:00:00.000Z");
  });
});
