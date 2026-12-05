// R4-4-08: Sitter visits load states (Spanish catalog). A slow or failed read must never read as
// "no workspace" / "no booked visits"; a failure shows a translated error with Retry.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

let mockProviders;
let mockBookings;

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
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
  useMyProviders: () => mockProviders,
  useProviderBookings: () => mockBookings,
  useMySittingVisits: () => ({ data: [], refetch: jest.fn() }),
  useLogSittingVisit: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

import SitterVisitsScreen from "./sitter-visits";

const ERROR_ES = "Algo salió mal. Intentá de nuevo.";

beforeEach(() => {
  mockProviders = { data: [{ id: 3, name: "Cozy Sits" }], isLoading: false, refetch: jest.fn() };
  mockBookings = { data: [], isLoading: false, refetch: jest.fn() };
});

test("bookings still loading: spinner, not 'Sin visitas reservadas'", () => {
  mockBookings = { data: undefined, isLoading: true, refetch: jest.fn() };
  const { getByTestId, queryByText } = render(<SitterVisitsScreen />);
  expect(getByTestId("sitter-visits-loading")).toBeTruthy();
  expect(queryByText("Sin visitas reservadas")).toBeNull();
});

test("bookings failed: Spanish error + Retry refetches bookings", () => {
  const refetch = jest.fn();
  mockBookings = { data: undefined, isLoading: false, isError: true, refetch };
  const { getByTestId, getByText, queryByText } = render(<SitterVisitsScreen />);
  expect(getByText(ERROR_ES)).toBeTruthy();
  expect(queryByText("Sin visitas reservadas")).toBeNull();
  fireEvent.press(getByTestId("sitter-visits-error-retry"));
  expect(refetch).toHaveBeenCalled();
});

test("workspace read failed: error, not 'Sin espacio de cuidador'", () => {
  const refetch = jest.fn();
  mockProviders = { data: undefined, isLoading: false, isError: true, refetch };
  const { getByTestId, queryByText } = render(<SitterVisitsScreen />);
  expect(queryByText("Sin espacio de cuidador")).toBeNull();
  fireEvent.press(getByTestId("sitter-visits-error-retry"));
  expect(refetch).toHaveBeenCalled();
});

test("real empty answer still shows the empty state", () => {
  const { getByText } = render(<SitterVisitsScreen />);
  expect(getByText("Sin visitas reservadas")).toBeTruthy();
});
