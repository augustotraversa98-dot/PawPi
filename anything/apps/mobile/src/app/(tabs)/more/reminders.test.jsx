// Android pass A-06 / E-11: the Routines/Settings segmented control is announced to
// TalkBack as tabs with a selected state, and the labels are localized (Spanish).
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/components/Health/Reminders/RoutinesTab", () => () => null);
jest.mock("@/components/Health/Reminders/SettingsTab", () => () => null);

import RemindersRoutinesScreen from "./reminders";
const es = require("@/i18n/locales/es.json");

test("tabs expose role=tab and the selected state, in Spanish", () => {
  const { getAllByRole, getByText } = render(<RemindersRoutinesScreen />);
  const tabs = getAllByRole("tab");
  expect(tabs).toHaveLength(2);
  expect(getByText(es.remindersScreen.tabRoutines)).toBeTruthy();
  expect(tabs[0].props.accessibilityState).toEqual({ selected: true });
  expect(tabs[1].props.accessibilityState).toEqual({ selected: false });

  fireEvent.press(getByText(es.remindersScreen.tabSettings));
  const after = getAllByRole("tab");
  expect(after[0].props.accessibilityState).toEqual({ selected: false });
  expect(after[1].props.accessibilityState).toEqual({ selected: true });
});
