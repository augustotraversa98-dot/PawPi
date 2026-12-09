// Sitter visit log (night run 2, R2-H): a double tap posts the update once, and Back with a typed
// update asks before throwing it away (EN copy from the real catalog).
import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

const mockLog = jest.fn();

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
jest.mock("@/hooks/useProviders", () => ({
  useMyProviders: () => ({ data: [{ id: 3, name: "Cozy Sits" }], isLoading: false }),
  useProviderBookings: () => ({
    data: [{ id: 11, capability: "sitter", booking_status: "confirmed", pet_id: 5, pet_name: "Rex" }],
    refetch: jest.fn(),
  }),
  useMySittingVisits: () => ({ data: [], refetch: jest.fn() }),
  useLogSittingVisit: () => ({ mutateAsync: mockLog, isPending: false }),
}));

import SitterVisitsScreen from "./sitter-visits";

beforeEach(() => {
  mockLog.mockReset();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test("a double tap posts the visit update once", async () => {
  let resolve;
  mockLog.mockImplementation(() => new Promise((r) => { resolve = r; }));
  const view = render(<SitterVisitsScreen />);
  fireEvent.press(view.getByTestId("sitter-log-11"));
  fireEvent.changeText(view.getByPlaceholderText(/happy pup/), "Fed and walked");
  fireEvent.press(view.getByTestId("sitter-visit-post"));
  fireEvent.press(view.getByTestId("sitter-visit-post"));
  expect(mockLog).toHaveBeenCalledTimes(1);
  expect(mockLog.mock.calls[0][0]).toMatchObject({ booking_id: 11, notes: "Fed and walked" });
  resolve({});
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Visit logged", expect.any(String)));
});

test("closing with a typed update asks first", () => {
  const view = render(<SitterVisitsScreen />);
  fireEvent.press(view.getByTestId("sitter-log-11"));
  fireEvent.changeText(view.getByPlaceholderText(/happy pup/), "Half written");
  fireEvent.press(view.getAllByLabelText("Close").pop());
  expect(Alert.alert).toHaveBeenCalledWith(
    "Discard changes?",
    "Your update for the owner won't be posted.",
    expect.any(Array),
  );
});
