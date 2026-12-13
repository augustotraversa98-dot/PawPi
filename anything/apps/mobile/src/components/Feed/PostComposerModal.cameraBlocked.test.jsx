// QA night 2026-12-05 (Android): with the camera blocked, "Take a photo" in the daily-moment composer said to allow the
// camera in Settings but offered only OK. Once the system prompt can't show again it now offers Open settings.
import React from "react";
import { Alert, Linking } from "react-native";
import { render, fireEvent, waitFor } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());

const mockRequestCameraPerm = jest.fn();
const mockLaunchCamera = jest.fn();
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: (...args) => mockRequestCameraPerm(...args),
  launchCameraAsync: (...args) => mockLaunchCamera(...args),
}));
jest.mock("expo-av", () => {
  const React = require("react");
  const { View } = require("react-native");
  return { ResizeMode: { COVER: "cover" }, Video: (props) => React.createElement(View, props) };
});

import { PostComposerModal } from "./PostComposerModal";

let alertSpy;
beforeEach(() => {
  mockRequestCameraPerm.mockReset().mockResolvedValue({ granted: true });
  mockLaunchCamera.mockReset();
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ eligible: false }) });
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

const renderComposer = () =>
  render(<PostComposerModal visible petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />);

test("camera blocked for good: the alert offers Cancel + Open settings, which opens the app's settings", async () => {
  mockRequestCameraPerm.mockResolvedValue({ granted: false, canAskAgain: false });
  const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
  const { getByTestId } = renderComposer();
  fireEvent.press(getByTestId("composer-take-photo"));
  await waitFor(() => expect(alertSpy).toHaveBeenCalled());
  const [title, , buttons] = alertSpy.mock.calls[0];
  expect(title).toBe("Camera access needed");
  expect(buttons.map((b) => b.text)).toEqual(["Cancel", "Open settings"]);
  buttons[1].onPress();
  expect(openSettings).toHaveBeenCalled();
  expect(mockLaunchCamera).not.toHaveBeenCalled();
  openSettings.mockRestore();
});

// Android QA 2026-12-12 (R2-02): after the first "Don't allow" the alert said "allow it in Settings" with only OK, so a
// tester who said no once could not post. Posting needs the camera, so Open settings is offered right away.
test("camera denied once: the alert already offers Cancel + Open settings (the next tap still asks again)", async () => {
  mockRequestCameraPerm.mockResolvedValue({ granted: false, canAskAgain: true });
  const { getByTestId } = renderComposer();
  fireEvent.press(getByTestId("composer-take-photo"));
  await waitFor(() => expect(alertSpy).toHaveBeenCalled());
  expect(alertSpy.mock.calls[0][2].map((b) => b.text)).toEqual(["Cancel", "Open settings"]);
  expect(mockLaunchCamera).not.toHaveBeenCalled();
});
