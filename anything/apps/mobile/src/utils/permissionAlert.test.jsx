// Android QA pass (H): a refused permission always leaves a way back to the app's Settings page
// (on Android, after two refusals the system dialog never shows again), and "My location" never
// silently does nothing.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert, Linking } from "react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("@/hooks/useSearch", () => ({ useDebouncedValue: (v) => v }));
jest.mock("expo-location", () => ({
  requestForegroundPermissionsAsync: jest.fn(),
  getForegroundPermissionsAsync: jest.fn(async () => ({ status: "denied" })),
  getCurrentPositionAsync: jest.fn(),
  reverseGeocodeAsync: jest.fn(),
  geocodeAsync: jest.fn(),
}));
jest.mock("@/utils/mapsAvailable", () => ({ __esModule: true, mapsAvailable: () => false, default: () => false }));
jest.mock("react-native-maps", () => ({ __esModule: true, default: () => null, Marker: () => null, PROVIDER_DEFAULT: "default" }));

import * as Location from "expo-location";
import { alertPermissionDenied, openAppSettings } from "./permissionAlert";
import MapLocationPicker from "@/components/Map/MapLocationPicker";

const es = require("@/i18n/locales/es.json");
const en = require("@/i18n/locales/en.json");

let alertSpy;
beforeEach(() => {
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

test("the new copy exists in both languages", () => {
  for (const k of ["openSettings", "locationOffTitle", "locationOffBody"]) {
    expect(typeof en.common[k]).toBe("string");
    expect(typeof es.common[k]).toBe("string");
    expect(es.common[k]).not.toBe(en.common[k]);
  }
});

test("alertPermissionDenied offers Cancel + Open settings, and Open settings opens the app's settings", async () => {
  const t = (k) => k;
  alertPermissionDenied(t, "Title", "Body");
  const [title, body, buttons] = alertSpy.mock.calls[0];
  expect(title).toBe("Title");
  expect(body).toBe("Body");
  expect(buttons.map((b) => b.text)).toEqual(["common.cancel", "common.openSettings"]);
  await buttons[1].onPress();
  expect(Linking.openSettings).toHaveBeenCalled();
});

test("openAppSettings never throws when the platform refuses", async () => {
  Linking.openSettings.mockRejectedValueOnce(new Error("no activity"));
  await expect(openAppSettings()).resolves.toBeUndefined();
});

test("'My location' with location refused explains it (in Spanish) and offers Settings", async () => {
  // Refused for good (Android: twice "Don't allow"): the H-09 helper reads this before any dialog.
  Location.getForegroundPermissionsAsync.mockResolvedValue({ status: "denied", canAskAgain: false });
  Location.requestForegroundPermissionsAsync.mockResolvedValue({ status: "denied", canAskAgain: false });
  const onChange = jest.fn();
  const { getByTestId } = render(
    <MapLocationPicker value={null} onChange={onChange} showAddress address="" onAddressChange={() => {}} />,
  );
  fireEvent.press(getByTestId("map-location-picker-locate"));
  await waitFor(() => expect(alertSpy).toHaveBeenCalled());
  const [title, , buttons] = alertSpy.mock.calls[alertSpy.mock.calls.length - 1];
  expect(title).toBe(es.common.locationOffTitle);
  expect(buttons[1].text).toBe(es.common.openSettings);
  expect(onChange).not.toHaveBeenCalled();
  expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled(); // the system dialog can't show anyway
});
