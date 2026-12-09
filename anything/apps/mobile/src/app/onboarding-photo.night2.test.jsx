// Night run 2 (area I): the onboarding photo screens scroll on small phones / large fonts, "Skip" really means no
// photo (a photo saved on an earlier pass is forgotten), and a camera refused for good offers Settings (Spanish).
import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert, Linking } from "react-native";

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ photoUri: "file:///dog.jpg" }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("expo-image", () => ({ Image: () => null }));
jest.mock("@/utils/onboardingGuard", () => ({ useLeaveOnboardingIfHasPets: jest.fn() }));
jest.mock("@/telemetry/track", () => ({ trackFunnel: jest.fn(), trackTap: jest.fn() }));
jest.mock("@/components/onboarding/UseDifferentAccountLink", () => () => null);
jest.mock("@/components/onboarding/HaveInviteCodeLink", () => () => null);
jest.mock("expo-image-picker", () => ({
  MediaTypeOptions: { Images: "Images" },
  getMediaLibraryPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));
jest.mock("expo-camera", () => ({
  Camera: {
    getCameraPermissionsAsync: jest.fn(async () => ({ status: "denied", canAskAgain: false })),
    requestCameraPermissionsAsync: jest.fn(async () => ({ status: "denied", canAskAgain: false })),
  },
}));

import * as ImagePicker from "expo-image-picker";
import OnboardingPhotoScreen from "./onboarding-photo";
import OnboardingPhotoPreviewScreen from "./onboarding-photo-preview";

const es = require("@/i18n/locales/es.json");
const storage = () => {
  const mod = require("@react-native-async-storage/async-storage");
  return mod.default ?? mod;
};

let alertSpy;
beforeEach(async () => {
  jest.clearAllMocks();
  await storage().clear();
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

test("the photo screen scrolls (buttons never fall off a small screen)", () => {
  const screen = render(<OnboardingPhotoScreen />);
  expect(screen.getByTestId("onboarding-photo-scroll")).toBeTruthy();
});

test("'Omitir por ahora' forgets a photo saved on an earlier pass, then opens the wizard", async () => {
  await storage().setItem("onboarding_pet_photo", "file:///old.jpg");
  await storage().setItem("create_first_moment", "true");
  const screen = render(<OnboardingPhotoScreen />);
  fireEvent.press(screen.getByText(es.onboarding.photoSkipForNow));
  await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/onboarding", params: { step: "1" } }));
  expect(await storage().getItem("onboarding_pet_photo")).toBeNull();
  expect(await storage().getItem("create_first_moment")).toBeNull();
});

test("preview: 'Omitir foto' also forgets the saved photo", async () => {
  await storage().setItem("onboarding_pet_photo", "file:///old.jpg");
  const screen = render(<OnboardingPhotoPreviewScreen />);
  expect(screen.getByTestId("onboarding-photo-preview-scroll")).toBeTruthy();
  fireEvent.press(screen.getByText(es.onboarding.previewSkipPhoto));
  await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/onboarding", params: { step: "1" } }));
  expect(await storage().getItem("onboarding_pet_photo")).toBeNull();
});

test("preview: Retake with the camera refused for good offers Abrir ajustes (no dead end)", async () => {
  const screen = render(<OnboardingPhotoPreviewScreen />);
  fireEvent.press(screen.getByText(es.onboarding.previewRetake));
  await waitFor(() => expect(alertSpy).toHaveBeenCalled());
  const [title, , buttons] = alertSpy.mock.calls[0];
  expect(title).toBe(es.onboarding.previewCameraPermTitle);
  expect(buttons.map((b) => b.text)).toEqual([es.common.cancel, es.common.openSettings]);
  buttons[1].onPress();
  expect(Linking.openSettings).toHaveBeenCalled();
  expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
});
