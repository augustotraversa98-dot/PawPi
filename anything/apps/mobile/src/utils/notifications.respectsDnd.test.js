// Do Not Disturb / Focus regression. An owner reported meal reminders "still bothering" them in Do Not
// Disturb. The app never asked the OS to break through, but nothing pinned that down: iOS used its implicit
// default and the Android channel relied on bypassDnd's default. These tests lock it:
//   • every routine reminder is scheduled at iOS interruption level "active" — even one flagged timeSensitive
//     (that flag drives the in-app countdown card, not the OS);
//   • the Android "default" channel never bypasses DND.

jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => {}),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted", granted: true })),
  requestPermissionsAsync: jest.fn(async () => ({ status: "granted", granted: true })),
  scheduleNotificationAsync: jest.fn(async () => "notif-id"),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationPriority: { HIGH: "high", DEFAULT: "default" },
  SchedulableTriggerInputTypes: { DATE: "date", DAILY: "daily" },
}));

import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import {
  scheduleReminderNotification,
  initNotifications,
  REMINDER_INTERRUPTION_LEVEL,
} from "./notifications";

const HOUR = 60 * 60 * 1000;
const meal = (timeSensitive) => ({
  id: `reminder_feeding_1_${timeSensitive}`,
  type: "feeding",
  title: "Lunch",
  description: "Time for lunch",
  timeSensitive,
  nextTriggerAt: new Date(Date.now() + HOUR).toISOString(),
});

beforeEach(() => Notifications.scheduleNotificationAsync.mockClear());

test("the pinned level is the normal, Focus-respecting one", () => {
  expect(REMINDER_INTERRUPTION_LEVEL).toBe("active");
});

test.each([false, true, undefined])(
  "a reminder (timeSensitive=%s) never asks iOS to break through Focus",
  async (timeSensitive) => {
    await scheduleReminderNotification(meal(timeSensitive));
    const { content } = Notifications.scheduleNotificationAsync.mock.calls[0][0];
    expect(content.interruptionLevel).toBe("active");
  },
);

test("the Android reminders channel never bypasses Do Not Disturb", async () => {
  const originalOS = Platform.OS;
  Platform.OS = "android";
  try {
    await initNotifications();
    const [, channel] = Notifications.setNotificationChannelAsync.mock.calls[0];
    expect(channel.bypassDnd).toBe(false);
  } finally {
    Platform.OS = originalOS;
  }
});
