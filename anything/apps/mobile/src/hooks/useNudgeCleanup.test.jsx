// useNudgeCleanup: runs when the app starts and every time it comes back to the front, whatever screen is showing and
// whoever is signed in. (The daily nudge used to be cleaned up only from the Getting started card on the owner Feed.)
import React from "react";
import { AppState } from "react-native";
import { render } from "@testing-library/react-native";

const mockRun = jest.fn(async () => null);
jest.mock("@/utils/nudgeCleanup", () => ({ runNudgeCleanup: (...a) => mockRun(...a) }));

let mockHandlers = [];
const mockRemove = jest.fn();

import { useNudgeCleanup } from "./useNudgeCleanup";

function Probe() {
  useNudgeCleanup();
  return null;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockHandlers = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation((type, handler) => {
    mockHandlers.push({ type, handler });
    return { remove: mockRemove };
  });
});

afterEach(() => jest.restoreAllMocks());

it("runs once when the app starts", () => {
  render(<Probe />);
  expect(mockRun).toHaveBeenCalledTimes(1);
});

it("runs again each time the app comes back to the front, not when it leaves", () => {
  render(<Probe />);
  const { handler } = mockHandlers.find((h) => h.type === "change");
  handler("background");
  handler("inactive");
  expect(mockRun).toHaveBeenCalledTimes(1);
  handler("active");
  expect(mockRun).toHaveBeenCalledTimes(2);
});

it("stops listening when it unmounts", () => {
  const { unmount } = render(<Probe />);
  unmount();
  expect(mockRemove).toHaveBeenCalledTimes(1);
});

it("a failing cleanup does not break rendering", () => {
  mockRun.mockRejectedValueOnce(new Error("boom"));
  expect(() => render(<Probe />)).not.toThrow();
});
