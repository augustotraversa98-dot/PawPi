// Render pins for "Welcome back" (E12): the warm headline renders; a real friend moment + upcoming
// milestone show when present; the streak-repair CTA appears only when available and calls repair; the
// opt-out is present. i18n resolves against the real English catalog.

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

let mockData;
let mockRepair;
let mockOptOut;

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => ({}) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("expo-image", () => ({ Image: () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 7, name: "Rex" } }),
  usePetProfile: () => ({ data: [{ id: 7, name: "Rex" }] }),
}));
jest.mock("@/hooks/useReengagement", () => ({
  useReengagement: () => mockData,
  useReengagementAction: () => ({ repair: mockRepair, optOut: mockOptOut, markSeen: jest.fn() }),
}));

import WelcomeBackScreen from "./welcome-back";

beforeEach(() => {
  mockRepair = jest.fn().mockResolvedValue({});
  mockOptOut = jest.fn().mockResolvedValue({});
  mockData = {
    isLoading: false,
    data: {
      lapsed: true,
      welcome_back: {
        friends: [{ pet_id: 2, name: "Bella", image_url: "b.png", post_date: "2026-08-12" }],
        milestone: { kind: "gotcha", in_days: 3 },
        streak: { current: 0 },
        repair_available: true,
      },
    },
  };
});

test("shows the warm headline, a friend moment, and the milestone", () => {
  const { getByText, getByTestId } = render(<WelcomeBackScreen />);
  expect(getByText("Rex is so happy you're here 🐾")).toBeTruthy();
  expect(getByTestId("wb-friend-2")).toBeTruthy();
  expect(getByTestId("welcome-back-milestone")).toBeTruthy();
});

test("repair CTA appears and calls repair", () => {
  const { getByTestId } = render(<WelcomeBackScreen />);
  fireEvent.press(getByTestId("welcome-back-repair"));
  expect(mockRepair).toHaveBeenCalled();
});

test("no repair CTA when not available; empty friends shows a clean empty line", () => {
  mockData = {
    isLoading: false,
    data: { lapsed: true, welcome_back: { friends: [], milestone: null, repair_available: false } },
  };
  const { queryByTestId, getByText } = render(<WelcomeBackScreen />);
  expect(queryByTestId("welcome-back-repair")).toBeNull();
  expect(getByText("When Rex's friends post, you'll see them here 🐾")).toBeTruthy();
});

// R4-2-08: opened straight from a win-back push with nothing behind it, the close button opens home.
test("close with no history opens home instead of doing nothing", () => {
  mockRouter.canGoBack.mockImplementation(() => false);
  const { getByTestId } = render(<WelcomeBackScreen />);
  fireEvent.press(getByTestId("welcome-back-close"));
  expect(mockRouter.replace).toHaveBeenCalledWith("/(tabs)");
  expect(mockRouter.back).not.toHaveBeenCalled();
  mockRouter.canGoBack.mockImplementation(() => true);
});

describe("opt-out", () => {
  const { Alert } = require("react-native");
  const { act } = require("@testing-library/react-native");
  beforeEach(() => jest.spyOn(Alert, "alert").mockImplementation(() => {}));
  afterEach(() => Alert.alert.mockRestore());

  test("success: confirms and leaves the screen (it used to look like nothing happened)", async () => {
    mockOptOut = jest.fn(() => Promise.resolve({}));
    mockRouter.back.mockClear();
    const { getByTestId } = render(<WelcomeBackScreen />);
    await act(async () => fireEvent.press(getByTestId("welcome-back-optout")));
    expect(mockOptOut).toHaveBeenCalledTimes(1);
    expect(Alert.alert).toHaveBeenCalledWith("Done. We won't send you these reminders anymore.");
    expect(mockRouter.back).toHaveBeenCalled();
  });

  test("failure: says so instead of an unhandled rejection, and stays", async () => {
    mockOptOut = jest.fn(() => Promise.reject(new Error("offline")));
    mockRouter.back.mockClear();
    const { getByTestId } = render(<WelcomeBackScreen />);
    await act(async () => fireEvent.press(getByTestId("welcome-back-optout")));
    expect(Alert.alert).toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();
  });
});

// A failed read (bad connection on the win-back push) must not look like "nothing happened" and hide the streak repair.
test("a failed read says so with Retry instead of 'no friends' and a missing repair offer", () => {
  const refetch = jest.fn();
  mockData = { isLoading: false, isError: true, data: undefined, refetch };
  const { getByTestId, queryByTestId, queryByText } = render(<WelcomeBackScreen />);
  expect(getByTestId("welcome-back-error")).toBeTruthy();
  expect(queryByTestId("welcome-back-headline")).toBeNull();
  expect(queryByText("When Rex's friends post, you'll see them here 🐾")).toBeNull();
  fireEvent.press(getByTestId("welcome-back-error-retry"));
  expect(refetch).toHaveBeenCalled();
});

test("a refetch that fails while the last answer is on screen keeps showing it", () => {
  mockData = { ...mockData, isError: true, refetch: jest.fn() };
  const { getByTestId, queryByTestId } = render(<WelcomeBackScreen />);
  expect(getByTestId("welcome-back-repair")).toBeTruthy();
  expect(queryByTestId("welcome-back-error")).toBeNull();
});
