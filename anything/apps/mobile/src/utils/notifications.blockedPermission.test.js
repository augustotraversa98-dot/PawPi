// Android pass E: when the OS will no longer show its own notification dialog (canAskAgain false —
// denied twice on Android 13+, once on iOS, or switched off in Android settings), the explainer's
// "Enable reminders" button did nothing: a dead end on the Getting-started card, and a useless alert
// on every launch. Startup now stays silent; a tap offers the phone's settings.
jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  AndroidNotificationPriority: { HIGH: "high", DEFAULT: "default" },
}));

import * as Notifications from "expo-notifications";
import { Alert, Linking } from "react-native";
import { requestNotificationPermissions } from "./notifications";

const pressButton = (label) =>
  Alert.alert.mockImplementation((_title, _body, buttons) => {
    buttons?.find((b) => b.text === label)?.onPress?.();
  });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
});

describe("requestNotificationPermissions when the OS will not ask again", () => {
  beforeEach(() => {
    Notifications.getPermissionsAsync.mockResolvedValue({ status: "denied", granted: false, canAskAgain: false });
  });

  it("startup (no user action): no alert, no OS request, resolves false", async () => {
    expect(await requestNotificationPermissions()).toBe(false);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it("after a tap: offers the phone's settings instead of a button that does nothing", async () => {
    pressButton("Open settings");
    expect(await requestNotificationPermissions({ fromUserAction: true })).toBe(false);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(Alert.alert.mock.calls[0][0]).toBe("Notifications are off");
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe("requestNotificationPermissions normal paths", () => {
  it("already granted → true with no alert", async () => {
    Notifications.getPermissionsAsync.mockResolvedValue({ status: "granted", granted: true });
    expect(await requestNotificationPermissions({ fromUserAction: true })).toBe(true);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it("can still ask → explainer, then the OS dialog", async () => {
    Notifications.getPermissionsAsync.mockResolvedValue({ status: "undetermined", canAskAgain: true });
    Notifications.requestPermissionsAsync.mockResolvedValue({ status: "granted", granted: true });
    pressButton("Enable reminders");
    expect(await requestNotificationPermissions()).toBe(true);
    expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it("a native failure inside the OS request resolves false instead of hanging", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    Notifications.getPermissionsAsync.mockResolvedValue({ status: "denied", canAskAgain: true });
    Notifications.requestPermissionsAsync.mockRejectedValue(new Error("boom"));
    pressButton("Enable reminders");
    await expect(requestNotificationPermissions()).resolves.toBe(false);
  });
});
