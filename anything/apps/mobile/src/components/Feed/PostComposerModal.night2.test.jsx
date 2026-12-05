// Night run 2 (area B): the composer never drops a picked photo silently, never leaves a dead camera button,
// and caps the caption at the server's limit. EN copy from the real catalog; ES keys exist (i18n parity suite).

import React from "react";
import { Alert, Modal } from "react-native";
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

import { PostComposerModal, MAX_CAPTION_LENGTH } from "./PostComposerModal";

let alertSpy;
beforeEach(() => {
  mockRequestCameraPerm.mockReset().mockResolvedValue({ granted: true });
  mockLaunchCamera.mockReset();
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ eligible: false }) });
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

const openWithPhoto = async (onClose = jest.fn()) => {
  mockLaunchCamera.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///m.jpg" }] });
  const utils = render(<PostComposerModal visible petName="Rex" onClose={onClose} onPost={jest.fn()} />);
  fireEvent.press(utils.getByTestId("composer-take-photo"));
  await waitFor(() => expect(utils.getByTestId("composer-caption")).toBeTruthy());
  return utils;
};

test("Android Back on the preview asks before throwing the photo away", async () => {
  const onClose = jest.fn();
  const { UNSAFE_getByType } = await openWithPhoto(onClose);
  UNSAFE_getByType(Modal).props.onRequestClose();
  expect(onClose).not.toHaveBeenCalled();
  expect(alertSpy).toHaveBeenCalledWith(
    "Discard this moment?",
    "Your photo and caption won't be saved.",
    expect.any(Array),
  );
  // "Discard" closes; "Keep editing" is the cancel button.
  const buttons = alertSpy.mock.calls[0][2];
  expect(buttons[0]).toMatchObject({ text: "Keep editing", style: "cancel" });
  buttons[1].onPress();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("Android Back on the camera step (nothing picked) just closes", () => {
  const onClose = jest.fn();
  const { UNSAFE_getByType } = render(
    <PostComposerModal visible petName="Rex" onClose={onClose} onPost={jest.fn()} />,
  );
  UNSAFE_getByType(Modal).props.onRequestClose();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(alertSpy).not.toHaveBeenCalled();
});

test("a camera that fails to open shows a friendly message instead of an unhandled rejection", async () => {
  mockLaunchCamera.mockRejectedValue(new Error("Activity destroyed"));
  const { getByTestId } = render(
    <PostComposerModal visible petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );
  fireEvent.press(getByTestId("composer-take-photo"));
  await waitFor(() =>
    expect(alertSpy).toHaveBeenCalledWith("Error", "We couldn't open the camera. Please try again."),
  );
  expect(getByTestId("composer-take-photo")).toBeTruthy(); // still on the camera step
});

test("the caption is capped at the server's limit (a long caption can't fail after the upload)", async () => {
  const { getByTestId } = await openWithPhoto();
  expect(MAX_CAPTION_LENGTH).toBe(2000);
  expect(getByTestId("composer-caption").props.maxLength).toBe(2000);
});
