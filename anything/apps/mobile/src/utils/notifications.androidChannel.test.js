// Android shows the notification channel's name in the phone's settings (Settings → Apps → PawPi →
// Notifications). It was the English word "Reminders" for everyone; it now follows the app language.

jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => {}),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted", granted: true })),
  requestPermissionsAsync: jest.fn(async () => ({ status: "granted", granted: true })),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationPriority: { HIGH: "high", DEFAULT: "default" },
}));

// Resolve copy from the real Spanish locale, the way the app does for an es-AR phone.
jest.mock("@/utils/appAlert", () => {
  const es = require("@/i18n/locales/es.json");
  return {
    translate: (key, fallback) =>
      key.split(".").reduce((o, k) => (o ? o[k] : undefined), es) ?? fallback,
  };
});

import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import en from "@/i18n/locales/en.json";
import es from "@/i18n/locales/es.json";

const originalOS = Platform.OS;
afterEach(() => {
  Platform.OS = originalOS;
});

test("the Android reminders channel is named in the app language", async () => {
  Platform.OS = "android";
  const { initNotifications } = require("./notifications");
  await initNotifications();
  expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith(
    "default",
    expect.objectContaining({ name: "Recordatorios" }),
  );
});

test("the channel name exists in both languages", () => {
  expect(en.permissionAlerts.remindersChannel).toBe("Reminders");
  expect(es.permissionAlerts.remindersChannel).toBe("Recordatorios");
});
