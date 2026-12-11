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
// The mic itself (recording, consent, the server call) is VoiceSetupBar's job; here a button hands the wizard what the
// server would answer, so the test is about how onboarding uses it.
let mockSaid = {};
jest.mock("@/components/onboarding/VoiceSetupBar", () => {
  const { Pressable, Text } = require("react-native");
  return {
    __esModule: true,
    default: ({ asking, hero, person, intro, onFields }) => (
      <Pressable testID={`fake-voice-${asking}`} onPress={() => onFields(mockSaid)}>
        <Text>{hero ? "hero" : "step"}</Text>
        {!!person && <Text testID="fake-voice-person">{person}</Text>}
        {!!intro && <Text testID="fake-voice-intro">{intro}</Text>}
      </Pressable>
    ),
  };
});
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({
    invalidateQueries: jest.fn(),
    refetchQueries: jest.fn(),
    resetQueries: jest.fn(),
  }),
}));

import OnboardingScreen, { nextUnansweredStep, VOICE_STEP_FIELD } from "./onboarding";

const filled = { name: "Phoebe", handle: "phoebe_bird", breed: "periquito", birthday: "", ageYears: "2", ageMonths: "", gender: "female", weight: "0.04", weightUnit: "kg", notes: "" };

describe("nextUnansweredStep", () => {
  test("skips every step the owner's words already answered and stops at the first gap", () => {
    expect(nextUnansweredStep(1, filled)).toBe(6); // only the optional notes are left
    expect(nextUnansweredStep(1, { ...filled, gender: "" })).toBe(4);
    expect(nextUnansweredStep(6, filled)).toBe(7); // review
    expect(nextUnansweredStep(1, { ...filled, notes: "juega mucho" })).toBe(7);
  });

  test("the handle step has no mic; every other question step does", () => {
    expect(Object.keys(VOICE_STEP_FIELD).map(Number)).toEqual([0, 2, 3, 4, 5, 6]);
  });
});

describe("OnboardingScreen — onboarding by voice", () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    mockVoiceOn = true;
    mockRouter.push.mockClear();
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ available: true, suggestions: ["phoebe_bird"] }) });
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  test("describing the pet on the first step fills the form and goes on to the photo, as typing the name would", () => {
    mockSaid = { species: "bird", name: "Phoebe", breed: "periquito", age_years: 2, age_months: 9, gender: "female", weight: 0.035, weight_unit: "kg" };
    const screen = render(<OnboardingScreen />);
    expect(screen.getByText("hero")).toBeTruthy();
    act(() => {
      fireEvent.press(screen.getByTestId("fake-voice-name"));
    });
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/onboarding-photo", params: { name: "Phoebe", species: "bird" } });
    // The handle step (no mic) is next; the server's free handle fills it.
    expect(screen.queryByTestId("fake-voice-name")).toBeNull();
  });

  test("after the handle, Next skips what was said and lands on the first gap (gender), which has its own mic", async () => {
    mockSaid = { species: "dog", name: "Mango", breed: "mestizo", age_years: 3, weight: 12, weight_unit: "kg" };
    const screen = render(<OnboardingScreen />);
    act(() => {
      fireEvent.press(screen.getByTestId("fake-voice-name"));
    });
    fireEvent.changeText(screen.getByTestId("onboarding-handle-input"), "mango_dog");
    await waitFor(() => expect(screen.getByTestId("onboarding-next").props.accessibilityState?.disabled).toBe(false));
    fireEvent.press(screen.getByTestId("onboarding-next"));
    expect(screen.getByTestId("fake-voice-gender")).toBeTruthy();

    // Answering the gender by voice moves on by itself, past the weight already said, to the optional notes.
    mockSaid = { gender: "male" };
    act(() => {
      fireEvent.press(screen.getByTestId("fake-voice-gender"));
    });
    expect(screen.getByTestId("fake-voice-notes")).toBeTruthy();
  });

  test("personal: greets the owner by first name, then 'let's talk about Mango' once, on the first step after the name", async () => {
    mockUser = { id: 1, name: "Augusto Traversa" };
    mockSaid = { species: "dog", name: "Mango", breed: "mestizo", age_years: 3, weight: 12, weight_unit: "kg" };
    const screen = render(<OnboardingScreen />);
    expect(screen.getByTestId("fake-voice-person").props.children).toBe("Augusto");
    act(() => {
      fireEvent.press(screen.getByTestId("fake-voice-name"));
    });
    fireEvent.changeText(screen.getByTestId("onboarding-handle-input"), "mango_dog");
    await waitFor(() => expect(screen.getByTestId("onboarding-next").props.accessibilityState?.disabled).toBe(false));
    fireEvent.press(screen.getByTestId("onboarding-next"));
    expect(screen.getByTestId("fake-voice-gender")).toBeTruthy();
    expect(screen.getByTestId("fake-voice-intro").props.children).toBe("Great, Augusto, let's talk about Mango.");
    mockSaid = { gender: "male" };
    act(() => {
      fireEvent.press(screen.getByTestId("fake-voice-gender"));
    });
    expect(screen.getByTestId("fake-voice-notes")).toBeTruthy();
    expect(screen.queryByTestId("fake-voice-intro")).toBeNull();
    mockUser = null;
  });

  test("an answer that does not fill the step on screen stays there, and typing still works", () => {
    mockSaid = { notes: "es miedoso" };
    const screen = render(<OnboardingScreen />);
    act(() => {
      fireEvent.press(screen.getByTestId("fake-voice-name"));
    });
    expect(mockRouter.push).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByTestId("onboarding-name"), "Copete");
    expect(screen.getByTestId("onboarding-next").props.accessibilityState?.disabled).toBe(false);
  });

  test("no mic at all while Quick add is off", () => {
    mockVoiceOn = false;
    const screen = render(<OnboardingScreen />);
    expect(screen.queryByTestId("fake-voice-name")).toBeNull();
  });
});
