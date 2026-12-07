// Android pass E — Reminder settings:
//  - Push / Time-sensitive / Sound switches were screen-local state nothing read (turning "Push
//    Notifications" off still delivered every reminder; all three reset on reopen). Hidden until wired.
//  - Coming back from the phone's settings must refresh the permission card (it kept saying "off").
import React from "react";
import { AppState } from "react-native";
import { render, act, screen } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
  openSettingsAsync: jest.fn(),
  SchedulableTriggerInputTypes: { DATE: "date" },
}));
jest.mock("@/hooks/useBottomClearance", () => () => 0);
jest.mock("./DogReminderSwitches", () => () => null);

import * as Notifications from "expo-notifications";
import SettingsTab from "./SettingsTab";

let appStateListener;
beforeEach(() => {
  jest.clearAllMocks();
  appStateListener = null;
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, cb) => {
    appStateListener = cb;
    return { remove: jest.fn() };
  });
});

describe.each(["en", "es"])("Reminder SettingsTab (%s)", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
  });
  afterAll(() => {
    delete global.__lang;
  });

  test("E-13: the explanation box uses brand tokens, not Material blue", async () => {
    Notifications.getPermissionsAsync.mockResolvedValue({ status: "granted" });
    const { toJSON } = render(<SettingsTab />);
    await act(async () => {});
    const json = JSON.stringify(toJSON());
    for (const hex of ["#E3F2FD", "#BBDEFB", "#1565C0", "#1976D2", "#4DB8E8", "#E0F2FE"]) {
      expect(json).not.toContain(hex);
    }
  });

  test("no switches that do nothing", async () => {
    Notifications.getPermissionsAsync.mockResolvedValue({ status: "granted" });
    render(<SettingsTab />);
    await act(async () => {});
    expect(screen.UNSAFE_queryAllByType(require("react-native").Switch)).toHaveLength(0);
  });

  test("no read-only 'Default Snooze Duration' card that looks like a setting but cannot be changed", async () => {
    Notifications.getPermissionsAsync.mockResolvedValue({ status: "granted" });
    render(<SettingsTab />);
    await act(async () => {});
    const L = require(`@/i18n/locales/${lang}.json`).reminderSettings;
    expect(screen.queryByText(L.snoozeDurationTitle)).toBeNull();
  });

  test("returning to the app re-reads the permission (enabled in phone settings)", async () => {
    Notifications.getPermissionsAsync.mockResolvedValue({ status: "denied" });
    render(<SettingsTab />);
    await act(async () => {});
    expect(Notifications.getPermissionsAsync).toHaveBeenCalledTimes(1);
    Notifications.getPermissionsAsync.mockResolvedValue({ status: "granted" });
    await act(async () => {
      appStateListener("active");
    });
    expect(Notifications.getPermissionsAsync).toHaveBeenCalledTimes(2);
  });

  test("a failing permission read does not crash the screen", async () => {
    Notifications.getPermissionsAsync.mockRejectedValue(new Error("native"));
    expect(() => render(<SettingsTab />)).not.toThrow();
    await act(async () => {});
  });
});
