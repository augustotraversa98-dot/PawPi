// Changing the app language in Settings restarts the app on iOS, because the system tab bar doesn't re-lay out its
// items when their titles change after it is on screen (build 49: labels dropped and clipped, "Tiendas" truncated).

import React from "react";
import { Platform } from "react-native";
import { render, fireEvent, waitFor } from "@testing-library/react-native";

const mockBack = jest.fn();
const mockReplace = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: mockBack, replace: mockReplace }),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
// The live i18n object that setLocalePreference changes.
const mockI18n = { language: "en" };
jest.mock("react-i18next", () => {
  const base = require("@/i18n/testMock").makeReactI18nextMock();
  return {
    ...base,
    // Like react-i18next 17, the component gets a snapshot; only getI18n() is live.
    useTranslation: () => ({ ...base.useTranslation(), i18n: { ...mockI18n } }),
    getI18n: () => mockI18n,
  };
});
const mockReloadApp = jest.fn();
jest.mock("@/utils/reloadApp", () => ({ reloadApp: (...a) => mockReloadApp(...a) }));
jest.mock("@/utils/auth/useAuth", () => ({ useAuth: () => ({ setAuth: jest.fn() }) }));
jest.mock("@/i18n/localePreference", () => ({
  getLocalePreference: jest.fn().mockResolvedValue("en"),
  setLocalePreference: jest.fn(async (value) => {
    mockI18n.language = value === "system" ? "en" : value;
  }),
}));
jest.mock("@/components/Health/WalkActivity/WalkTrackingSettings", () => () => null);

const mockGetBizPrefs = jest
  .fn()
  .mockResolvedValue({ walk_requests: true, biz_booking: true, biz_review: false });
const mockSetBizCategory = jest.fn().mockResolvedValue({ walk_requests: false });
jest.mock("@/utils/businessNotificationPrefs", () => ({
  CHANNEL_GROUP: { PUSH: "push", OPTIONAL: "optional", INAPP: "inapp" },
  BUSINESS_NOTIF_CATEGORIES: [
    { key: "walk_requests", group: "push", labelKey: "bizNotif.walkRequests", hintKey: "bizNotif.walkRequestsHint" },
    { key: "biz_booking", group: "push", labelKey: "bizNotif.booking", hintKey: "bizNotif.bookingHint" },
    { key: "biz_review", group: "optional", labelKey: "bizNotif.review", hintKey: "bizNotif.reviewHint" },
  ],
  BUSINESS_NOTIF_INFO_CATEGORIES: [
    { key: "biz_follow", group: "inapp", labelKey: "bizNotif.follow", hintKey: "bizNotif.followHint" },
  ],
  categoryDefaultEnabled: (k) => k !== "biz_review", // push→true, optional(biz_review)→false
  getBusinessNotificationPrefs: (...a) => mockGetBizPrefs(...a),
  setBusinessCategoryEnabled: (...a) => mockSetBizCategory(...a),
}));

const mockGetOwnerPrefs = jest.fn().mockResolvedValue(null);
const mockSetOwnerCategory = jest.fn().mockResolvedValue(true);
const mockGetQuiet = jest.fn().mockResolvedValue(null);
const mockSetQuiet = jest.fn();
jest.mock("@/utils/ownerNotificationPrefs", () => ({
  getOwnerNotificationPrefs: (...a) => mockGetOwnerPrefs(...a),
  setOwnerCategoryEnabled: (...a) => mockSetOwnerCategory(...a),
  getQuietHours: (...a) => mockGetQuiet(...a),
  setQuietHours: (...a) => mockSetQuiet(...a),
  formatHour: (h) => `${String(h).padStart(2, "0")}:00`,
}));

import AppSettings from "./AppSettings";

const realOS = Platform.OS;
beforeEach(() => {
  jest.clearAllMocks();
  mockI18n.language = "en";
  mockGetOwnerPrefs.mockResolvedValue(null);
  mockGetQuiet.mockResolvedValue(null);
});
afterEach(() => {
  Platform.OS = realOS;
});

it("iOS: picking another language restarts the app so the tab bar is built with the new names", async () => {
  Platform.OS = "ios";
  const { getByTestId } = render(<AppSettings />);
  fireEvent.press(getByTestId("lang-es"));
  await waitFor(() => expect(mockReloadApp).toHaveBeenCalledTimes(1));
});

it("iOS: picking the language already in use does not restart", async () => {
  Platform.OS = "ios";
  const { getByTestId } = render(<AppSettings />);
  fireEvent.press(getByTestId("lang-en"));
  await waitFor(() => expect(require("@/i18n/localePreference").setLocalePreference).toHaveBeenCalled());
  expect(mockReloadApp).not.toHaveBeenCalled();
});

it("Android: the language changes in place, no restart", async () => {
  Platform.OS = "android";
  const { getByTestId } = render(<AppSettings />);
  fireEvent.press(getByTestId("lang-es"));
  await waitFor(() => expect(require("@/i18n/localePreference").setLocalePreference).toHaveBeenCalledWith("es"));
  expect(mockReloadApp).not.toHaveBeenCalled();
});
