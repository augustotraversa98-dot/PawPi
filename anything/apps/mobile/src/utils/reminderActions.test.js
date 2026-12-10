// The buttons registered for each reminder type (both platforms).
jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  setNotificationCategoryAsync: jest.fn(async () => null),
  AndroidNotificationPriority: { HIGH: "high", DEFAULT: "default" },
}));
import * as Notifications from "expo-notifications";
import { reminderActionCategories, registerReminderActionCategories, REMINDER_ACTIONS } from "./notifications";

test("a dose gets Mark given (opens the app) + Snooze (does not)", () => {
  const cats = reminderActionCategories();
  for (const type of ["medical_care", "medication"]) {
    expect(cats[type].map((a) => a.identifier)).toEqual([REMINDER_ACTIONS.GIVEN, REMINDER_ACTIONS.SNOOZE]);
    expect(cats[type][0].options.opensAppToForeground).toBe(true);
    expect(cats[type][1].options.opensAppToForeground).toBe(false);
    expect(cats[type][0].buttonTitle).toBeTruthy();
  }
  expect(cats.feeding.map((a) => a.identifier)).toEqual([REMINDER_ACTIONS.LOG_AS_USUAL, REMINDER_ACTIONS.SNOOZE]);
  expect(cats.walk.map((a) => a.identifier)).toEqual([REMINDER_ACTIONS.SNOOZE]);
});

test("every category is registered with the OS", async () => {
  await registerReminderActionCategories();
  const ids = Notifications.setNotificationCategoryAsync.mock.calls.map((c) => c[0]);
  expect(ids).toEqual(expect.arrayContaining(["medical_care", "medication", "feeding"]));
});
