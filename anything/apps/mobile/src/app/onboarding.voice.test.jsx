// Onboarding by voice: the owner describes the pet and the wizard fills itself, skipping what was said; manual input
// stays on every step.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { act } from "react-test-renderer";

jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);
const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  canGoBack: jest.fn(() => true),
};
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
jest.mock("@/components/DateField", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("expo-image", () => ({ Image: () => null }));
// The has-pets guard is covered on its own (utils/onboardingGuard.test.jsx + the cases at the bottom
// of this file); stubbing it here keeps the existing tests' fetch-call-order assertions about the
// handle-availability check meaningful.
const mockHasPets = jest.fn(() => Promise.resolve(false));
const mockNoteBounce = jest.fn();
jest.mock("@/utils/onboardingGuard", () => ({
  APP_HOME: "/(tabs)",
  useLeaveOnboardingIfHasPets: jest.fn(),
  noteWizardForExistingOwner: (...args) => mockNoteBounce(...args),
  accountAlreadyHasPets: (...args) => mockHasPets(...args),
}));
let mockUser = null;
jest.mock("@/utils/auth/useUser", () => ({
  __esModule: true,
  default: () => ({ data: mockUser }),
}));
jest.mock("@/utils/useUpload", () => ({
  __esModule: true,
  default: () => [jest.fn(), { loading: false }],
}));
// Quick add status reads the shared query client; onboarding only needs "off" here.
let mockVoiceOn = true;
jest.mock("@/hooks/useSmartEntryStatus", () => ({
  useSmartEntryStatus: () => mockVoiceOn,
  useSmartEntryInfo: () => ({ enabled: mockVoiceOn, voice: true, speak: false }),
}));
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({
    invalidateQueries: jest.fn(),
    refetchQueries: jest.fn(),
    resetQueries: jest.fn(),
  }),
}));

import OnboardingScreen from "./onboarding";

// Voice is not on the pet-detail steps any more (Tats, 2026-12-12): name, breed, age, gender, weight and notes are a few
// taps by hand, and a misheard answer there saved the wrong name and age. The voice talk is offered after the pet exists,
// in the quick setup, when the owner picks health or tracking.
describe("OnboardingScreen — no voice on the pet-detail steps", () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    mockVoiceOn = true;
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ available: true, suggestions: ["phoebe_dog"] }) });
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  test("no mic on the first step even while Quick add is on; the name is typed", () => {
    const screen = render(<OnboardingScreen />);
    expect(screen.queryByTestId("onboarding-voice")).toBeNull();
    expect(screen.queryByTestId("onboarding-voice-mic")).toBeNull();
    fireEvent.changeText(screen.getByTestId("onboarding-name"), "Phoebe");
    expect(screen.getByTestId("onboarding-next").props.accessibilityState?.disabled).toBe(false);
  });

  test("no mic on the steps after the name either", async () => {
    const screen = render(<OnboardingScreen />);
    fireEvent.changeText(screen.getByTestId("onboarding-name"), "Phoebe");
    act(() => {
      fireEvent.press(screen.getByTestId("onboarding-next"));
    });
    fireEvent.changeText(screen.getByTestId("onboarding-handle-input"), "phoebe_dog");
    await waitFor(() => expect(screen.getByTestId("onboarding-next").props.accessibilityState?.disabled).toBe(false));
    fireEvent.press(screen.getByTestId("onboarding-next"));
    expect(screen.queryByTestId("onboarding-voice")).toBeNull();
    expect(screen.queryByTestId("onboarding-voice-mic")).toBeNull();
  });
});
