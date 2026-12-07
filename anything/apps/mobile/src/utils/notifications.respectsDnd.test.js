// Do Not Disturb / Focus policy. Routine reminders respect DND; only a reminder the owner explicitly
// marked urgent (the per-reminder "time-sensitive" switch) may break through:
//   • iOS: "active" by default, "timeSensitive" only for timeSensitive === true;
//   • Android: "default" channel (never bypasses DND) vs the "urgent_reminders" channel (asks to bypass);
//   • new meals and walks default to NOT urgent.

jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => {}),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted", granted: true })),
  requestPermissionsAsync: jest.fn(async () => ({ status: "granted", granted: true })),
  scheduleNotificationAsync: jest.fn(async () => "notif-id"),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  AndroidImportance: { HIGH: 4, MAX: 5 },
  AndroidNotificationPriority: { HIGH: "high", DEFAULT: "default" },
  SchedulableTriggerInputTypes: { DATE: "date", DAILY: "daily" },
}));

import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import {
  scheduleReminderNotification,
  initNotifications,
  reminderDeliveryFor,
  REMINDER_INTERRUPTION_LEVEL,
} from "./notifications";
import { DEFAULT_WALK } from "@/constants/walkRoutineDefaults";
import en from "@/i18n/locales/en.json";
import es from "@/i18n/locales/es.json";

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

test("the default level is the normal, Focus-respecting one", () => {
  expect(REMINDER_INTERRUPTION_LEVEL).toBe("active");
});

test.each([false, undefined, null, "true", 1])(
  "a reminder not explicitly urgent (timeSensitive=%p) respects Focus / DND",
  async (timeSensitive) => {
    await scheduleReminderNotification(meal(timeSensitive));
    const { content, trigger } = Notifications.scheduleNotificationAsync.mock.calls[0][0];
    expect(content.interruptionLevel).toBe("active");
    expect(trigger.channelId).toBe("default");
  },
);

test("a reminder the owner marked urgent breaks through (iOS time-sensitive, Android urgent channel)", async () => {
  await scheduleReminderNotification(meal(true));
  const { content, trigger } = Notifications.scheduleNotificationAsync.mock.calls[0][0];
  expect(content.interruptionLevel).toBe("timeSensitive");
  expect(trigger.channelId).toBe("urgent_reminders");
  expect(reminderDeliveryFor({ timeSensitive: true })).toEqual({
    interruptionLevel: "timeSensitive",
    channelId: "urgent_reminders",
  });
});

test("Android: default channel never bypasses DND; the urgent channel asks to", async () => {
  const originalOS = Platform.OS;
  Platform.OS = "android";
  try {
    await initNotifications();
    const channels = Object.fromEntries(Notifications.setNotificationChannelAsync.mock.calls);
    expect(channels.default.bypassDnd).toBe(false);
    expect(channels.urgent_reminders.bypassDnd).toBe(true);
    expect(channels.urgent_reminders.importance).toBe(Notifications.AndroidImportance.MAX);
  } finally {
    Platform.OS = originalOS;
  }
});

test("new walks are not urgent by default", () => {
  expect(DEFAULT_WALK.timeSensitive).toBe(false);
});

test("the urgent channel and switch copy exist in EN and ES", () => {
  expect(en.permissionAlerts.urgentRemindersChannel).toBeTruthy();
  expect(es.permissionAlerts.urgentRemindersChannel).toBeTruthy();
  expect(en.routinesUi.feeding.timeSensitive).toMatch(/Do Not Disturb/);
  expect(es.routinesUi.feeding.timeSensitive).toMatch(/No molestar/);
});
