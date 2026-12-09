// Book-a-sitter form (night run 2, R2-H): the owner can now pick the visit TIME (it was fixed at
// 09:00 with no control), a time that already passed is refused, a double tap books once, and
// whitespace-only notes are not sent.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

const mockBook = jest.fn();
let mockDate = "2099-07-01";
let mockTime = "18:45";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
jest.mock("@/components/DateField", () => {
  const { Pressable } = require("react-native");
  return { __esModule: true, default: ({ onChange, testID }) => <Pressable testID={testID} onPress={() => onChange(mockDate)} /> };
});
jest.mock("@/components/TimeField", () => {
  const { Pressable, Text } = require("react-native");
  return {
    __esModule: true,
    default: ({ value, onChange, testID }) => (
      <Pressable testID={testID} onPress={() => onChange(mockTime)}>
        <Text>{value}</Text>
      </Pressable>
    ),
  };
});
jest.mock("@/components/Providers/RatingBadge", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: () => <View /> };
});
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 5, name: "Rex" } }),
}));
jest.mock("@/hooks/useProviders", () => ({
  useDiscoverProviders: () => ({
    data: [{ id: 1, slug: "cozy-sits", name: "Cozy Sits" }],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  }),
  useSittingVisits: () => ({ data: [] }),
  useBookProvider: () => ({ mutateAsync: mockBook, isPending: false }),
}));

import SittingScreen from "./sitting";

beforeEach(() => {
  mockDate = "2099-07-01";
  mockTime = "18:45";
  mockBook.mockReset().mockResolvedValue({});
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

function openForm() {
  const view = render(<SittingScreen />);
  fireEvent.press(view.getByTestId("sitting-book-1"));
  return view;
}

test("the visit time can be chosen and is what gets booked", async () => {
  const view = openForm();
  expect(view.getByTestId("sitting-time")).toBeTruthy();
  fireEvent.press(view.getByTestId("sitting-date"));
  fireEvent.press(view.getByTestId("sitting-time"));
  fireEvent.press(view.getByTestId("sitting-confirm"));
  await waitFor(() => expect(mockBook).toHaveBeenCalledTimes(1));
  expect(mockBook.mock.calls[0][0]).toMatchObject({
    capability: "sitter",
    appointment_date: "2099-07-01",
    appointment_time: "18:45",
  });
});

test("a time earlier today is refused (no POST)", () => {
  jest.useFakeTimers({ now: new Date(2099, 6, 1, 20, 0), doNotFake: ["nextTick", "setImmediate"] });
  try {
    const view = openForm();
    fireEvent.press(view.getByTestId("sitting-date"));
    fireEvent.press(view.getByTestId("sitting-time")); // 18:45 < 20:00
    fireEvent.press(view.getByTestId("sitting-confirm"));
    expect(Alert.alert).toHaveBeenCalledWith("That time has passed", "Pick a time later than now.");
    expect(mockBook).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test("a double tap books once and whitespace-only notes are not sent", async () => {
  let resolve;
  mockBook.mockImplementation(() => new Promise((r) => { resolve = r; }));
  const view = openForm();
  fireEvent.press(view.getByTestId("sitting-date"));
  fireEvent.changeText(view.getByPlaceholderText(/Keys under the mat/), "   ");
  fireEvent.press(view.getByTestId("sitting-confirm"));
  fireEvent.press(view.getByTestId("sitting-confirm"));
  expect(mockBook).toHaveBeenCalledTimes(1);
  expect(mockBook.mock.calls[0][0].notes).toBeNull();
  resolve({});
  await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
});
