// TestFlight build 43: a reminder tapped with no connection opened the app on "couldn't reach PawPi", whose only other
// exits (Back, Start over) sign the user out — "I got kicked". An owner who already finished onboarding on this phone
// now goes straight into the app, still signed in; the screens refresh once the phone is online.

import React from "react";
import { render } from "@testing-library/react-native";

const mockSetAuth = jest.fn();
let mockAuth;
let mockOnboarded;

jest.mock("expo-router", () => ({
  Redirect: ({ href }) => {
    const { Text } = require("react-native");
    return <Text>{`redirect:${href}`}</Text>;
  },
  useRouter: () => ({ replace: jest.fn() }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("@react-native-async-storage/async-storage", () => ({
  setItem: jest.fn(() => Promise.resolve()),
  getItem: jest.fn((k) => Promise.resolve(k === "has_completed_onboarding" ? mockOnboarded : null)),
}));
jest.mock("@/utils/auth/useAuth", () => ({ useAuth: () => mockAuth }));
jest.mock("../../__create/boot-trace", () => ({ markBootStep: jest.fn(), markBootComplete: jest.fn() }));
jest.mock("@/utils/notificationDeepLink", () => ({ markNavigationReady: jest.fn() }));
jest.mock("@/components/ui", () => ({ PawMark: () => null }));

import { queryClient } from "@/utils/queryClient";
import EntryPoint from "./index";

const GOOD = "eyJhbGciOiJkaXIifQ..abc-_1.def.ghi";

beforeEach(() => {
  jest.clearAllMocks();
  queryClient.clear();
  mockAuth = { isReady: true, auth: { jwt: GOOD }, setAuth: mockSetAuth };
  global.fetch = jest.fn(() => Promise.reject(Object.assign(new TypeError("Network request failed"), { name: "TypeError" })));
});

test("offline launch, onboarded on this phone → into the app, never signed out", async () => {
  mockOnboarded = "true";
  const { findByText, queryByText } = render(<EntryPoint />);
  await findByText("redirect:/(tabs)");
  expect(queryByText("Try again")).toBeNull();
  expect(mockSetAuth).not.toHaveBeenCalled();
});

test("offline launch, not onboarded here → the retry screen (never onboarding)", async () => {
  mockOnboarded = null;
  const { findByText, queryByText } = render(<EntryPoint />);
  await findByText("Try again");
  expect(queryByText("redirect:/onboarding")).toBeNull();
  expect(mockSetAuth).not.toHaveBeenCalled();
});
