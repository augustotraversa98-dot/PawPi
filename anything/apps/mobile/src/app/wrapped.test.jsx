// Render pins for Wrapped (ticket 2.49): enough data → stat slides render + are shareable;
// thin data → the empty-safe "growing" state (no fabricated stats).

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

let mockHistory;

const mockReplace = jest.fn();
const mockBack = jest.fn();
let mockCanGoBack = true;
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: mockBack, push: jest.fn(), replace: mockReplace, canGoBack: () => mockCanGoBack }),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
let shareCount = 0;
jest.mock("@/components/Feed/MemoryShareButton", () => ({
  MemoryShareButton: () => {
    shareCount += 1;
    return null;
  },
}));
jest.mock("@/utils/dateUtils", () => ({ getLocalPostDateString: () => "2026-12-31" }));
let mockCurrentPet = null; // null = the default resolved active pet
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => mockCurrentPet ?? { data: { id: 1, name: "Rex" } },
}));
jest.mock("@/hooks/useMemories", () => ({ usePetHistory: () => mockHistory }));

import WrappedScreen from "./wrapped";

beforeEach(() => {
  mockCurrentPet = null;
  shareCount = 0;
});

test("enough data → stat slides render and are shareable", () => {
  const dates = Array.from({ length: 15 }, (_, i) => `2026-04-${String(i + 1).padStart(2, "0")}`);
  mockHistory = { data: dates.map((d, i) => ({ id: i, post_date: d, image_url: "x" })), isLoading: false };
  const { getByTestId } = render(<WrappedScreen />);
  expect(getByTestId("slide-intro")).toBeTruthy();
  expect(getByTestId("slide-posts")).toBeTruthy();
  expect(getByTestId("slide-streak")).toBeTruthy();
  expect(shareCount).toBeGreaterThan(0); // each slide is shareable
});

test("thin data → empty-safe growing state, no fabricated stats", () => {
  mockHistory = { data: [{ id: 1, post_date: "2026-01-01", image_url: "x" }], isLoading: false };
  const { getByTestId, queryByTestId } = render(<WrappedScreen />);
  expect(getByTestId("wrapped-empty")).toBeTruthy();
  expect(queryByTestId("slide-intro")).toBeNull();
});

// Night run 2 (area B).
test("a failed history load shows an error with Retry, not the 'growing' message", () => {
  const refetch = jest.fn();
  mockHistory = { data: undefined, isLoading: false, isError: true, refetch };
  const { getByTestId, queryByTestId } = render(<WrappedScreen />);
  expect(queryByTestId("wrapped-empty")).toBeNull();
  fireEvent.press(getByTestId("wrapped-error-retry"));
  expect(refetch).toHaveBeenCalled();
});

test("Back never dead-ends: with no history it opens Memories (B-12)", () => {
  mockHistory = { data: [], isLoading: false };
  mockCanGoBack = false;
  const { getByTestId } = render(<WrappedScreen />);
  fireEvent.press(getByTestId("wrapped-back"));
  expect(mockReplace).toHaveBeenCalledWith("/memories");
  expect(mockBack).not.toHaveBeenCalled();
  mockCanGoBack = true;
});

// Cold open: until the pets read answers there is no pet id, so the history query is DISABLED (not loading). It used to
// show "your Wrapped is growing"; now it waits, and a failed pets read says so with a Retry.
test("no pet resolved yet → a spinner, not the 'growing' message", () => {
  mockCurrentPet = { data: null, isLoading: true, isError: false, refetch: jest.fn() };
  mockHistory = { data: undefined, isLoading: false, isError: false, refetch: jest.fn() };
  const { getByTestId, queryByTestId } = render(<WrappedScreen />);
  expect(getByTestId("wrapped-loading")).toBeTruthy();
  expect(queryByTestId("wrapped-empty")).toBeNull();
});

test("the pets read failed → error + Retry (retries the pets read), not the 'growing' message", () => {
  const refetchPets = jest.fn();
  mockCurrentPet = { data: null, isLoading: false, isError: true, refetch: refetchPets };
  mockHistory = { data: undefined, isLoading: false, isError: false, refetch: jest.fn() };
  const { getByTestId, queryByTestId } = render(<WrappedScreen />);
  expect(getByTestId("wrapped-error")).toBeTruthy();
  expect(queryByTestId("wrapped-empty")).toBeNull();
  fireEvent.press(getByTestId("wrapped-error-retry"));
  expect(refetchPets).toHaveBeenCalled();
});
