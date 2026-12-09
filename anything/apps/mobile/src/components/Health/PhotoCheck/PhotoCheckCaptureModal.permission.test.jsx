// Android dead end: after "Don't ask again" (or two refusals on Android 11+) the camera permission prompt never shows
// again, so a plain "permission required" alert left the owner stuck. The alert now offers the app's system settings
// when the system will not ask again, and stays a plain alert while it still can.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert, Linking } from "react-native";
import * as ImagePicker from "expo-image-picker";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 48, left: 0, right: 0 }) }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: jest.fn(),
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(async () => ({ canceled: true })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true })),
}));
jest.mock("@/utils/useUpload", () => ({ __esModule: true, default: () => [jest.fn(), { loading: false }] }));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 7, name: "Mango" } }) }));
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: jest.fn() }) }));
jest.mock("@/hooks/useHealthReinforcement", () => ({ invalidateHealthGraph: jest.fn() }));

import PhotoCheckCaptureModal from "./PhotoCheckCaptureModal";

beforeEach(() => {
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

test("camera refused for good: the alert offers Abrir ajustes, which opens the app settings", async () => {
  ImagePicker.requestCameraPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
  const { getByText } = render(<PhotoCheckCaptureModal visible bodyArea="ears" onClose={jest.fn()} />);
  fireEvent.press(getByText("Sacar foto"));

  await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
  const [title, , buttons] = Alert.alert.mock.calls[0];
  expect(title).toBe("Se necesita permiso de cámara");
  expect(buttons.map((b) => b.text)).toEqual(["Cancelar", "Abrir ajustes"]);
  buttons[1].onPress();
  expect(Linking.openSettings).toHaveBeenCalledTimes(1);
  expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
});

test("camera refused once (the system can still ask): a plain alert, no settings button", async () => {
  ImagePicker.requestCameraPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  const { getByText } = render(<PhotoCheckCaptureModal visible bodyArea="ears" onClose={jest.fn()} />);
  fireEvent.press(getByText("Sacar foto"));

  await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
  expect(Alert.alert.mock.calls[0][2]).toBeUndefined();
});

test("a settings app that cannot be opened does not throw", async () => {
  Linking.openSettings.mockRejectedValue(new Error("no activity"));
  ImagePicker.requestCameraPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
  const { getByText } = render(<PhotoCheckCaptureModal visible bodyArea="ears" onClose={jest.fn()} />);
  fireEvent.press(getByText("Sacar foto"));
  await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
  expect(() => Alert.alert.mock.calls[0][2][1].onPress()).not.toThrow();
});
