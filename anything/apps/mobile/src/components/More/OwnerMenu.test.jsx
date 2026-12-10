// The Profile tab's ☰ burger (ticket 2.39 menu, reused by 2.60): opening it must
// surface every former "More" destination + the My Dogs switcher, so nothing
// owner-level is orphaned once the Profile tab becomes the pet social profile.

import React from "react";
import { Alert } from "react-native";
import { render, fireEvent, waitFor } from "@testing-library/react-native";

jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockSetAuth = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));
jest.mock("@/utils/auth/useAuth", () => ({
  useAuth: () => ({ setAuth: mockSetAuth }),
}));
jest.mock("@/components/Pets/PetSwitcher", () => {
  const { Text } = require("react-native");
  return { PetSwitcher: () => <Text>MY_DOGS</Text> };
});
// Business item shows only for provider staff — control the providers list per test.
const providersState = { data: [] };
jest.mock("@/hooks/useProviders", () => ({
  useMyProviders: () => providersState,
}));
// Real English catalog so the localized Business item asserts as "Business".
jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);

import { OwnerMenu } from "./OwnerMenu";

// Logging out now asks first (QA 2026-10-16 bug 07): press the dialog's destructive button.
async function confirmLogoutDialog() {
  const call = Alert.alert.mock.calls[Alert.alert.mock.calls.length - 1];
  const destructive = call[2].find((b) => b.style === "destructive");
  await destructive.onPress();
}

test("tapping Log out shows a confirmation and does NOT log out until confirmed", () => {
  const { getByLabelText, getByText } = render(<OwnerMenu />);
  fireEvent.press(getByLabelText("Open menu"));
  fireEvent.press(getByText("Log out"));
  expect(Alert.alert).toHaveBeenCalledWith(
    "Log out?",
    expect.any(String),
    expect.arrayContaining([expect.objectContaining({ style: "cancel" })]),
  );
  expect(mockSetAuth).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
});

test("the menu no longer says 'Reset App Data'", () => {
  const { getByLabelText, queryByText } = render(<OwnerMenu />);
  fireEvent.press(getByLabelText("Open menu"));
  expect(queryByText("Reset App Data")).toBeNull();
});

beforeEach(() => {
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  mockPush.mockReset();
  mockReplace.mockReset();
  mockSetAuth.mockReset();
  providersState.data = [];
});

test("the burger opens a menu with every former More destination + My Dogs", () => {
  const { getByLabelText, getByText, queryByText } = render(<OwnerMenu />);

  // Closed initially.
  expect(queryByText("Community")).toBeNull();

  fireEvent.press(getByLabelText("Open menu"));

  // My Dogs switcher is reachable from here.
  expect(getByText("MY_DOGS")).toBeTruthy();
  // Every former More destination is present.
  [
    "Community",
    "My Hub",
    "Pet Profile",
    "Family & Caregivers",
    "Lost & Found",
    "Memories & Wrapped",
    "Reminders & Routines",
    "Settings",
    "Log out",
  ].forEach((label) => expect(getByText(label)).toBeTruthy());
});

test("a pure pet owner (no providers) sees NO Business entry", () => {
  providersState.data = [];
  const { getByLabelText, queryByText } = render(<OwnerMenu />);
  fireEvent.press(getByLabelText("Open menu"));
  expect(queryByText("Business")).toBeNull();
});

test("an account that is ALSO provider staff gets a Business entry → Business home", () => {
  providersState.data = [{ id: 7, name: "Clinic" }];
  const { getByLabelText, getByText } = render(<OwnerMenu />);
  fireEvent.press(getByLabelText("Open menu"));

  const item = getByText("Business");
  expect(item).toBeTruthy();
  fireEvent.press(item);
  expect(mockPush).toHaveBeenCalledWith("/business");
});

test("a pure pet owner can register a business from the menu (no sign-out needed); staff don't see it", () => {
  providersState.data = [];
  providersState.isSuccess = true;
  const first = render(<OwnerMenu />);
  fireEvent.press(first.getByLabelText("Open menu"));
  fireEvent.press(first.getByText("Register your pet business"));
  expect(mockPush).toHaveBeenCalledWith("/vet-business-access");
  first.unmount();

  providersState.data = [{ id: 7, name: "Clinic" }];
  const second = render(<OwnerMenu />);
  fireEvent.press(second.getByLabelText("Open menu"));
  expect(second.queryByText("Register your pet business")).toBeNull();
  providersState.data = [];
  delete providersState.isSuccess;
});

test("logout removes account storage but keeps language, notification prefs and the telemetry opt-out", async () => {
  const AsyncStorage = (() => { const m = require("@react-native-async-storage/async-storage"); return m.default ?? m; })();
  await AsyncStorage.clear();
  await AsyncStorage.multiSet([
    ["pawpi:locale", "es"],
    ["pawpi.notifPrefs.v1", '{"walks":false}'],
    ["pawpi.telemetry.enabled", "0"],
    ["pet_profile", '{"name":"Rex"}'],
    ["has_completed_onboarding", "true"],
    ["pawpi:selectedPetId", "7"],
  ]);

  const { getByLabelText, getByText } = render(<OwnerMenu />);
  fireEvent.press(getByLabelText("Open menu"));
  fireEvent.press(getByText("Log out"));
  await confirmLogoutDialog();

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/welcome"));
  expect(mockSetAuth).toHaveBeenCalledWith(null);
  expect((await AsyncStorage.getAllKeys()).sort()).toEqual(
    ["pawpi.notifPrefs.v1", "pawpi.telemetry.enabled", "pawpi:locale"].sort(),
  );
  await AsyncStorage.clear();
});

test("logout still drops the session when storage fails", async () => {
  const AsyncStorage = (() => { const m = require("@react-native-async-storage/async-storage"); return m.default ?? m; })();
  const spy = jest.spyOn(AsyncStorage, "getAllKeys").mockRejectedValueOnce(new Error("disk"));

  const { getByLabelText, getByText } = render(<OwnerMenu />);
  fireEvent.press(getByLabelText("Open menu"));
  fireEvent.press(getByText("Log out"));
  await confirmLogoutDialog();

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/welcome"));
  expect(mockSetAuth).toHaveBeenCalledWith(null);
  spy.mockRestore();
});

// Regression (More menu → "Familia y cuidadores" → onboarding): every menu item pushes ITS OWN screen — exactly one
// push, to the documented path, never to onboarding or the launch route "/" — whatever the account state. (The jump
// to onboarding itself was a navigation-stack bug, covered with real routers in utils/popStackOnTabLeave.test.jsx.)
describe("every menu item opens its own screen", () => {
  const ITEMS = [
    ["Community", "/(tabs)/more/community"],
    ["My Hub", "/(tabs)/more/hub"],
    ["Pet Profile", "/(tabs)/more/profile"],
    ["Family & Caregivers", "/pet-sharing"],
    ["Household & pets", "/household"], // the household screen used to have NO entry point at all (audit M10)
    ["Lost & Found", "/lost-found"],
    ["Memories & Wrapped", "/memories"],
    ["Care & training", "/training"], // the old centre tab, in the menu since Voice took its place (2026-12-10)
    ["Reminders & Routines", "/(tabs)/more/reminders"],
    ["Settings", "/(tabs)/more/settings"],
  ];

  test.each(ITEMS)("%s → %s", (label, path) => {
    const { getByLabelText, getByText } = render(<OwnerMenu />);
    fireEvent.press(getByLabelText("Open menu"));
    fireEvent.press(getByText(label));

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith(path);
    expect(path).not.toMatch(/onboarding/);
    expect(path).not.toBe("/");
    expect(mockReplace).not.toHaveBeenCalled(); // no navigation other than the one push
  });
});

// Round-2 J a11y: the trigger, close X and every row are labelled buttons with >=44pt targets.
test("menu trigger, close and rows are accessible buttons", () => {
  const s = render(<OwnerMenu />);
  const trigger = s.getByLabelText("Open menu");
  expect(trigger.props.accessibilityRole).toBe("button");
  fireEvent.press(trigger);
  const close = s.getByTestId("owner-menu-close");
  expect(close.props.accessibilityRole).toBe("button");
  expect(close.props.hitSlop).toEqual({ top: 11, bottom: 11, left: 11, right: 11 });
  expect(s.getByRole("button", { name: "Log out" })).toBeTruthy();
});
