import React from "react";
import { Alert } from "react-native";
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
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("@/utils/auth/useAuth", () => ({ useAuth: () => ({ setAuth: jest.fn() }) }));
jest.mock("@/i18n/localePreference", () => ({
  getLocalePreference: jest.fn().mockResolvedValue("en"),
  setLocalePreference: jest.fn(),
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

jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  openSettingsAsync: jest.fn(),
}));
import * as Notifications from "expo-notifications";
import AppSettings from "./AppSettings";

// QA 2026-12-12 R2-06: with notifications blocked by the phone, Settings showed every switch ON with no
// warning, and turning one on asked nothing.
beforeEach(() => {
  jest.clearAllMocks();
  mockGetOwnerPrefs.mockResolvedValue(null);
  mockGetQuiet.mockResolvedValue(null);
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

it("says notifications are blocked and offers to turn them on", async () => {
  Notifications.getPermissionsAsync.mockResolvedValue({ status: "denied" });
  Notifications.requestPermissionsAsync.mockResolvedValue({ status: "denied" });
  const { findByTestId } = render(<AppSettings />);
  fireEvent.press(await findByTestId("notif-permission-enable"));
  await waitFor(() => expect(Notifications.requestPermissionsAsync).toHaveBeenCalled());
  // Still no: the phone's settings are offered.
  await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
  const buttons = Alert.alert.mock.calls.at(-1)[2];
  expect(buttons.map((b) => b.text)).toEqual(["Maybe Later", "Open Settings"]);
});

it("turning a category on while blocked asks for the permission", async () => {
  Notifications.getPermissionsAsync.mockResolvedValue({ status: "denied" });
  Notifications.requestPermissionsAsync.mockResolvedValue({ status: "granted" });
  const { findByTestId, getByTestId } = render(<AppSettings />);
  await findByTestId("notif-permission-blocked");
  fireEvent(getByTestId("notif-toggle-streak"), "valueChange", true);
  await waitFor(() => expect(Notifications.requestPermissionsAsync).toHaveBeenCalled());
});

it("shows no card when notifications are allowed", async () => {
  Notifications.getPermissionsAsync.mockResolvedValue({ status: "granted" });
  const { queryByTestId, getByTestId } = render(<AppSettings />);
  await waitFor(() => expect(Notifications.getPermissionsAsync).toHaveBeenCalled());
  expect(queryByTestId("notif-permission-blocked")).toBeNull();
  expect(queryByTestId("notif-permission-granted")).toBeNull();
  expect(getByTestId("notif-toggle-streak")).toBeTruthy();
});
