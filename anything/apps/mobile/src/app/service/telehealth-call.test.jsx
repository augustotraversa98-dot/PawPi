// In-app telehealth call screen: renders joinUrl inside a WebView (not an external browser),
// and the close affordance navigates back. WebView, router, and icons are mocked.

import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";

let mockParams;
const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockCanGoBack = jest.fn(() => true);

jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: mockCanGoBack }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-native-webview", () => {
  const { View } = require("react-native");
  return { WebView: (props) => <View testID="webview" {...props} /> };
});

import TelehealthCallScreen from "./telehealth-call";
import {
  storeTelehealthJoinUrl,
  isAllowedJoinUrl,
  __resetTelehealthHandoff,
} from "@/utils/telehealthCallHandoff";

beforeEach(() => {
  __resetTelehealthHandoff();
  mockParams = { call: storeTelehealthJoinUrl("https://pawpi.daily.co/room?t=abc") };
  mockBack.mockReset();
  mockReplace.mockReset();
  mockCanGoBack.mockReset().mockReturnValue(true);
});

test("renders the join URL inside a WebView", () => {
  const { getByTestId } = render(<TelehealthCallScreen />);
  expect(getByTestId("webview").props.source).toEqual({
    uri: "https://pawpi.daily.co/room?t=abc",
  });
  expect(getByTestId("webview").props.originWhitelist).toEqual(["https://*"]);
});

// R6-1-01: every route is a deep link. pawpi://service/telehealth-call?joinUrl=<any page> used to load that
// page in the WebView (camera + mic auto-granted to its own host).
test("a deep link carrying its own joinUrl never reaches the WebView", () => {
  mockParams = { joinUrl: "https://evil.example/cam" };
  const { getByText, queryByTestId } = render(<TelehealthCallScreen />);
  expect(queryByTestId("webview")).toBeNull();
  expect(getByText("Couldn't load the video consult")).toBeTruthy();
});

test("a guessed or stale call key loads nothing", () => {
  mockParams = { call: "not-the-key", joinUrl: "https://evil.example/cam" };
  const { queryByTestId } = render(<TelehealthCallScreen />);
  expect(queryByTestId("webview")).toBeNull();
});

test("only https join URLs can be stored", () => {
  for (const bad of [
    "javascript:alert(1)",
    "http://pawpi.daily.co/room",
    "file:///data/data/x",
    "intent://x#Intent;end",
    "data:text/html,hi",
    "",
    null,
  ]) {
    expect(isAllowedJoinUrl(bad)).toBe(false);
    expect(storeTelehealthJoinUrl(bad)).toBeNull();
  }
  expect(isAllowedJoinUrl("https://pawpi.daily.co/room?t=1")).toBe(true);
});


test("the close affordance navigates back", () => {
  const { getByLabelText } = render(<TelehealthCallScreen />);
  fireEvent.press(getByLabelText("Leave call"));
  expect(mockBack).toHaveBeenCalledTimes(1);
  expect(mockReplace).not.toHaveBeenCalled();
});

test("with no navigation history, close falls back to the telehealth list", () => {
  mockCanGoBack.mockReturnValue(false);
  const { getByLabelText } = render(<TelehealthCallScreen />);
  fireEvent.press(getByLabelText("Leave call"));
  expect(mockReplace).toHaveBeenCalledWith("/service/telehealth");
});

test("no joinUrl → a clean message instead of an empty WebView", () => {
  mockParams = {};
  const { getByText, queryByTestId } = render(<TelehealthCallScreen />);
  expect(getByText("Couldn't load the video consult")).toBeTruthy();
  expect(queryByTestId("webview")).toBeNull();
});

test("(AUDIT A-33) a WebView that never loads falls back to the error screen after 15s", () => {
  jest.useFakeTimers();
  try {
    const { getByText, queryByText } = render(<TelehealthCallScreen />);
    // While loading, the error message is not shown.
    expect(queryByText("Couldn't load the video consult")).toBeNull();
    // The WebView never fires onLoadEnd — advance past the 15 s fallback.
    act(() => {
      jest.advanceTimersByTime(15000);
    });
    expect(getByText("Couldn't load the video consult")).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});
