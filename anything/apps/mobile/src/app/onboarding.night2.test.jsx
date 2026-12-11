// Night run 2 (area I): onboarding — Android Back walks the steps, keyboard Next submits, the new dog is saved with a
// trimmed name, the first-moment caption is translated, and a failing follow-up never hides that the dog exists.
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
jest.mock("@/utils/auth/useUser", () => ({
  __esModule: true,
  default: () => ({ data: null }),
}));
const mockUpload = jest.fn(async () => ({ url: "https://cdn.example/a.jpg" }));
jest.mock("@/utils/useUpload", () => ({
  __esModule: true,
  default: () => [mockUpload, { loading: false }],
}));
// Quick add status reads the shared query client; onboarding only needs "off" here.
jest.mock("@/hooks/useSmartEntryStatus", () => ({ useSmartEntryStatus: () => false, useSmartEntryInfo: () => ({ enabled: false }) }));
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({
    invalidateQueries: jest.fn(),
    refetchQueries: jest.fn(),
    resetQueries: jest.fn(),
  }),
}));

import { Alert, BackHandler } from "react-native";
import OnboardingScreen from "./onboarding";

const en = require("@/i18n/locales/en.json");
const es = require("@/i18n/locales/es.json");
const storage = () => {
  const mod = require("@react-native-async-storage/async-storage");
  return mod.default ?? mod;
};
const originalFetch = global.fetch;
let backHandlers;
let alertSpy;

beforeEach(async () => {
  await storage().clear();
  mockHasPets.mockResolvedValue(false);
  mockRouter.back.mockClear();
  backHandlers = [];
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((evt, fn) => {
    backHandlers.push(fn);
    return { remove: () => (backHandlers = backHandlers.filter((h) => h !== fn)) };
  });
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

// Android hardware Back: returns true when the wizard handled it.
const pressHardwareBack = () => backHandlers[backHandlers.length - 1]?.();

test("Android Back on a later step goes to the previous step, not out of the wizard", async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ available: true }) });
  const screen = render(<OnboardingScreen />);
  fireEvent.changeText(screen.getByTestId("onboarding-name"), "Buddy");
  fireEvent.press(screen.getByTestId("onboarding-next"));
  expect(screen.getByTestId("onboarding-handle-input")).toBeTruthy();
  let handled;
  act(() => {
    handled = pressHardwareBack();
  });
  expect(handled).toBe(true);
  expect(screen.getByTestId("onboarding-name").props.value).toBe("Buddy");
  expect(mockRouter.back).not.toHaveBeenCalled();
  // On the first step Back is left to the system (pops to the photo screen).
  expect(pressHardwareBack()).toBe(false);
});

test("the name field submits with the keyboard's Next key", () => {
  const screen = render(<OnboardingScreen />);
  const name = screen.getByTestId("onboarding-name");
  expect(name.props.returnKeyType).toBe("next");
  fireEvent.changeText(name, "Buddy");
  fireEvent(screen.getByTestId("onboarding-name"), "submitEditing");
  expect(screen.getByTestId("onboarding-handle-input")).toBeTruthy();
});

async function walkToReviewAndCreate(screen, name) {
  fireEvent.changeText(screen.getByTestId("onboarding-name"), name);
  fireEvent.press(screen.getByTestId("onboarding-next"));
  fireEvent.changeText(screen.getByTestId("onboarding-handle-input"), "buddy_the_dog");
  await waitFor(() =>
    expect(screen.getByTestId("onboarding-next").props.accessibilityState?.disabled).toBe(false),
  );
  fireEvent.press(screen.getByTestId("onboarding-next"));
  fireEvent.press(screen.getByTestId("breed-option-mixed"));
  fireEvent.press(screen.getByTestId("onboarding-next"));
  fireEvent.press(screen.getByTestId("birthday-unsure"));
  fireEvent.changeText(screen.getByTestId("estimated-age-years"), "3");
  fireEvent.press(screen.getByTestId("onboarding-next"));
  fireEvent.press(screen.getByTestId("onboarding-gender-female"));
  expect(screen.getByTestId("onboarding-gender-female").props.accessibilityState).toEqual(
    expect.objectContaining({ selected: true }),
  );
  fireEvent.press(screen.getByTestId("onboarding-next"));
  fireEvent.changeText(screen.getByTestId("onboarding-weight"), "12");
  fireEvent.press(screen.getByTestId("onboarding-next"));
  fireEvent.press(screen.getByText("Skip")); // notes
  fireEvent.press(screen.getByText(/^Create .*profile$/));
}

const calls = (pred) => global.fetch.mock.calls.filter(([url, init]) => pred(String(url), init));

test("the dog is created with a trimmed name, and the first moment's caption comes from the catalog (not fixed English)", async () => {
  await storage().setItem("onboarding_pet_photo", "file:///dog.jpg");
  await storage().setItem("create_first_moment", "true");
  global.fetch = jest.fn((url, init) =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: async () =>
        url === "/api/pets" && init?.method === "POST"
          ? { pet: { id: 1, name: "Buddy" } }
          : url === "/api/posts" && init?.method === "POST"
            ? { post: { id: 9 } }
            : url.startsWith("/api/posts")
              ? { posts: [] }
              : { available: true },
    }),
  );
  const screen = render(<OnboardingScreen />);
  await walkToReviewAndCreate(screen, "  Buddy  ");
  await waitFor(() => expect(calls((u, i) => u === "/api/posts" && i?.method === "POST")).toHaveLength(1));
  const pet = JSON.parse(calls((u, i) => u === "/api/pets" && i?.method === "POST")[0][1].body);
  expect(pet.name).toBe("Buddy");
  const post = JSON.parse(calls((u, i) => u === "/api/posts" && i?.method === "POST")[0][1].body);
  expect(post.caption).toBe(en.onboarding.firstMomentCaption.replace("{{name}}", "Buddy"));
  expect(es.onboarding.firstMomentCaption).toContain("{{name}}");
  expect(es.onboarding.firstMomentCaption).not.toBe(en.onboarding.firstMomentCaption);
});

test("once the dog exists, a failing first moment / profile update still ends on the focus step (no 'could not save')", async () => {
  await storage().setItem("onboarding_pet_photo", "file:///dog.jpg");
  await storage().setItem("create_first_moment", "true");
  global.fetch = jest.fn((url, init) => {
    if (url === "/api/pets" && init?.method === "POST") {
      return Promise.resolve({ ok: true, status: 201, json: async () => ({ pet: { id: 1, name: "Buddy" } }) });
    }
    if (url === "/api/user-profile" || String(url).startsWith("/api/posts")) {
      return Promise.reject(new TypeError("Network request failed"));
    }
    return Promise.resolve({ ok: true, json: async () => ({ available: true }) });
  });
  const screen = render(<OnboardingScreen />);
  await walkToReviewAndCreate(screen, "Buddy");
  // The dog exists: onboarding goes on to the focus step (and Skip lands on the ready screen), never an error.
  await waitFor(() => expect(screen.getByText(en.onboardingSetup.focus.title)).toBeTruthy());
  fireEvent.press(screen.getByTestId("focus-skip"));
  expect(screen.getByText(en.onboardingSetup.recap.zeroTitle.replace("{{name}}", "Buddy"))).toBeTruthy();
  expect(alertSpy).not.toHaveBeenCalled();
});

// R2-I-20 (night 7): step titles used the untrimmed name ("What breed is   Buddy ?").
test("step titles show the name without the spaces typed around it", async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ available: true }) });
  const screen = render(<OnboardingScreen />);
  fireEvent.changeText(screen.getByTestId("onboarding-name"), "  Buddy  ");
  fireEvent.press(screen.getByTestId("onboarding-next"));
  fireEvent.changeText(screen.getByTestId("onboarding-handle-input"), "buddy_the_dog");
  await waitFor(() =>
    expect(screen.getByTestId("onboarding-next").props.accessibilityState?.disabled).toBe(false),
  );
  fireEvent.press(screen.getByTestId("onboarding-next"));
  expect(screen.getByText(en.onboarding.breedTitle.replace("{{name}}", "Buddy"))).toBeTruthy();
});
