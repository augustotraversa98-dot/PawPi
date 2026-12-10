// Sweep 2026-12-10 (dupes): the hook-based trackers (Poo, Food & water, manual walk) disabled their save buttons only
// through isPending, which turns true after a re-render. Two quick taps on a busy phone both ran and logged the same
// entry twice. Each save now goes through useSingleFlight: one tap, one log; the next save works once it settles.
import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("en"));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 7, name: "Luna", species: "dog" } }) }));
jest.mock("@/utils/useUpload", () => {
  const hook = () => [jest.fn(async () => ({ key: "k" })), { loading: false }];
  return { __esModule: true, default: hook, useUpload: hook };
});
jest.mock("@/components/ui/PrivateImage", () => ({ __esModule: true, default: () => null }));
jest.mock("./WalkActivity/WalkTrackingSettings", () => () => null);
jest.mock("./WalkActivity/StartWalkModal", () => () => null);
jest.mock("./WalkActivity/PostWalkFeedbackModal", () => () => null);

// A save that stays in flight until the test settles it, so the second tap lands mid-save. isPending stays false,
// exactly as in the frame before React re-renders.
let release;
const mockSave = jest.fn(
  () =>
    new Promise((resolve, reject) => {
      release = (error) => (error ? reject(error) : resolve({}));
    }),
);
jest.mock("@/hooks/useHealthTracking", () => ({
  useLogPoo: () => ({ mutateAsync: mockSave, isPending: false }),
  useLogFood: () => ({ mutateAsync: mockSave, isPending: false }),
  useLogWalk: () => ({ mutateAsync: mockSave, isPending: false }),
}));

import PooTrackerModal from "./Poo/PooTrackerModal";
import FoodWaterTrackerModal from "./FoodWater/FoodWaterTrackerModal";
import WalkActivityModal from "./WalkActivity/WalkActivityModal";

const en = require("@/i18n/locales/en.json");

beforeEach(() => {
  mockSave.mockClear();
  jest.useFakeTimers();
});
afterEach(() => jest.useRealTimers());

test("Poo: two quick taps on 'Same as usual' save ONE log", async () => {
  const { getByText } = render(<PooTrackerModal visible onClose={jest.fn()} />);
  const button = getByText(en.trackers.poo.sameAsUsual);
  fireEvent.press(button);
  fireEvent.press(button);
  expect(mockSave).toHaveBeenCalledTimes(1);
  await act(async () => release());
});

test("Food: two quick taps on 'Same as usual' save ONE meal", async () => {
  const { getByText } = render(<FoodWaterTrackerModal visible onClose={jest.fn()} />);
  fireEvent.press(getByText(en.trackers.foodWater.optionFood));
  const button = getByText(en.trackers.foodWater.sameAsUsual);
  fireEvent.press(button);
  fireEvent.press(button);
  expect(mockSave).toHaveBeenCalledTimes(1);
  await act(async () => release());
});

test("Manual walk: two quick taps on Save log ONE walk; a failed save can be tapped again", async () => {
  const screen = render(<WalkActivityModal visible onClose={jest.fn()} />);
  const { getByText } = screen;
  fireEvent.press(getByText(en.trackers.walk.logManually));
  const { getAllByText } = screen;
  const all = getAllByText(en.trackers.walk.submit);
  const button = all[all.length - 1]; // the header title reads the same; the Save button is last
  fireEvent.press(button);
  fireEvent.press(button);
  expect(mockSave).toHaveBeenCalledTimes(1);
  // The first save fails: the lock is released, so the person can try again.
  await act(async () => release(new Error("offline")));
  fireEvent.press(button);
  expect(mockSave).toHaveBeenCalledTimes(2);
  await act(async () => {});
});
