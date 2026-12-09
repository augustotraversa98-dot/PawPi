// QA night 2026-12-05 (Android, 360dp): the search hint "Buscá mascotas, razas, dueños o negocios…" wrapped onto a
// clipped second line of the one-line field; numberOfLines on the TextInput doesn't stop that on Android. There the
// hint is a one-line Text under the empty field; iOS keeps the native placeholder.
import React from "react";
import { Platform } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props) => <View {...props} /> };
});
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/hooks/useSearch", () => ({
  useDebouncedValue: (v) => v,
  useSearch: () => ({ data: { pets: [], owners: [], providers: [] }, isLoading: false }),
}));
jest.mock("@/hooks/useDiscover", () => ({
  useDiscover: () => ({ data: { profiles: [], moments: [] }, isLoading: false }),
}));

const HINT = "Buscá mascotas, razas, dueños o negocios…";
const originalOS = Platform.OS;
afterEach(() => {
  Platform.OS = originalOS;
});

import SearchScreen from "./search";

it("on Android shows the hint as one line of text, not as the input's wrapping placeholder", () => {
  Platform.OS = "android";
  const { getByTestId, getByLabelText, queryByTestId } = render(<SearchScreen />);
  const hint = getByTestId("search-hint");
  expect(hint.props.numberOfLines).toBe(1);
  expect(hint.props.children).toBe(HINT);
  const input = getByLabelText(HINT);
  expect(input.props.placeholder).toBeUndefined();
  fireEvent.changeText(input, "border");
  expect(queryByTestId("search-hint")).toBeNull();
});

it("on iOS keeps the native placeholder", () => {
  Platform.OS = "ios";
  const { getByPlaceholderText, queryByTestId } = render(<SearchScreen />);
  expect(getByPlaceholderText(HINT)).toBeTruthy();
  expect(queryByTestId("search-hint")).toBeNull();
});
