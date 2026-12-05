// R4-4-16: Reminders → Upcoming while routines load / after a failed load. It used to say
// "No reminders scheduled" in both cases; now a spinner, or a translated error with Retry (EN + ES).
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

let mockRoutinesState;
const mockLoadRoutines = jest.fn(() => Promise.resolve());

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 4, name: "Rex" } }) }));
jest.mock("@/store/remindersStore", () => ({
  __esModule: true,
  default: () => ({
    reminders: [],
    completeReminder: jest.fn(),
    snoozeReminder: jest.fn(),
    deleteReminder: jest.fn(),
  }),
}));
jest.mock("@/store/routinesStore", () => ({ __esModule: true, default: () => mockRoutinesState }));
jest.mock("./CountdownCard", () => () => null);
jest.mock("./SnoozeModal", () => () => null);

import UpcomingTab from "./UpcomingTab";

const base = () => ({
  routines: [],
  initializeReminders: jest.fn(),
  loadRoutines: mockLoadRoutines,
  loading: false,
  error: null,
});

describe.each([
  ["en", "No reminders scheduled", "Something went wrong. Please try again."],
  ["es", "No hay recordatorios programados", "Algo salió mal. Intentá de nuevo."],
])("Upcoming reminders states (%s)", (lang, empty, errorMsg) => {
  beforeEach(() => {
    global.__lang = lang;
    mockLoadRoutines.mockClear();
    mockRoutinesState = base();
  });
  afterAll(() => {
    delete global.__lang;
  });

  test("loading: spinner, not the empty state", () => {
    mockRoutinesState = { ...base(), loading: true };
    const { getByTestId, queryByText } = render(<UpcomingTab />);
    expect(getByTestId("upcoming-loading")).toBeTruthy();
    expect(queryByText(empty)).toBeNull();
  });

  test("failed load: translated error, Retry reloads the routines", () => {
    mockRoutinesState = { ...base(), error: "Network request failed" };
    const { getByText, getByTestId, queryByText } = render(<UpcomingTab />);
    expect(queryByText(empty)).toBeNull();
    expect(getByText(errorMsg)).toBeTruthy();
    expect(queryByText("Network request failed")).toBeNull();
    fireEvent.press(getByTestId("upcoming-error-retry"));
    expect(mockLoadRoutines).toHaveBeenCalledWith(4);
  });

  test("loaded with nothing scheduled: the real empty state", () => {
    const { getByText } = render(<UpcomingTab />);
    expect(getByText(empty)).toBeTruthy();
  });
});
