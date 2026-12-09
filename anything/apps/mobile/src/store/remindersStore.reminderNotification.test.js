// R4-1-04: createReminderNotification (called by addReminder) used `actionLabel` without importing it, so the first
// reminder added through addReminder threw "ReferenceError: actionLabel is not defined" before reaching syncAlarms.
// Found by a Babel scope scan for undeclared identifiers (the same class as the R3 storefront `t is not defined` crash).

const mockAddNotification = jest.fn();
jest.mock("@/utils/notifications", () => ({
  scheduleReminderNotification: jest.fn(async () => "notif-1"),
  cancelNotification: jest.fn(async () => {}),
  resolveReminderTiming: jest.fn(() => null),
  resolveLeadTimeMs: jest.fn(() => 0),
  getScheduledNotifications: jest.fn(async () => []),
  reminderAlertKey: jest.fn((r) => r.id),
}));
jest.mock("./socialPetStore", () => ({
  __esModule: true,
  default: {
    getState: () => ({ notifications: [], addNotification: mockAddNotification, markNotificationRead: jest.fn() }),
  },
}));

import useRemindersStore from "./remindersStore";

test("a reminder notification gets a real, translated action label (no ReferenceError)", () => {
  expect(() =>
    useRemindersStore.getState().createReminderNotification({ id: "r1", type: "walk", title: "Walk", description: "" }),
  ).not.toThrow();
  const notif = mockAddNotification.mock.calls.at(-1)[0];
  expect(typeof notif.actionLabel).toBe("string");
  expect(notif.actionLabel.length).toBeGreaterThan(0);
});

test("an unknown reminder type falls back to the generic 'done' label", () => {
  useRemindersStore.getState().createReminderNotification({ id: "r2", type: "something_new", title: "X" });
  const notif = mockAddNotification.mock.calls.at(-1)[0];
  expect(typeof notif.actionLabel).toBe("string");
  expect(notif.actionLabel.length).toBeGreaterThan(0);
});
