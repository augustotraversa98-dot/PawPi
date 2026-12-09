// Edge-to-edge insets for content inside RN Modals (night run 2: H-08 / G-10).
import React from "react";
import { Platform, Text } from "react-native";
import { render } from "@testing-library/react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { useSafeInsetsOrZero, usePageSheetTopInset } from "./useSheetInsets";

function Probe() {
  const insets = useSafeInsetsOrZero();
  const top = usePageSheetTopInset();
  return <Text testID="probe">{`${insets.bottom}|${top}`}</Text>;
}

const INSETS = { top: 30, bottom: 48, left: 0, right: 0 };
const withInsets = (ui) => (
  <SafeAreaInsetsContext.Provider value={INSETS}>{ui}</SafeAreaInsetsContext.Provider>
);

afterEach(() => {
  Platform.OS = "ios";
});

test("Android: the full-screen pageSheet gets the status-bar inset; sheets get the nav-bar inset", () => {
  Platform.OS = "android";
  const { getByTestId } = render(withInsets(<Probe />));
  expect(getByTestId("probe").props.children).toBe("48|30");
});

test("iOS: a pageSheet already starts below the status bar (top 0), bottom inset still applies", () => {
  Platform.OS = "ios";
  const { getByTestId } = render(withInsets(<Probe />));
  expect(getByTestId("probe").props.children).toBe("48|0");
});

test("without a SafeAreaProvider it falls back to zero instead of throwing", () => {
  Platform.OS = "android";
  const { getByTestId } = render(<Probe />);
  expect(getByTestId("probe").props.children).toBe("0|0");
});
