// VoiceControls (round-2 J): a double tap on the mic while the consent lookup is pending starts dictation
// once; a storage failure asks for consent instead of an unhandled rejection; Open settings never throws;
// the consent screen clears the status bar in its edge-to-edge pageSheet. Spanish copy.
import React from "react";
import { Linking } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 40, bottom: 24, left: 0, right: 0 }),
}));
jest.mock("@/utils/auth/store", () => ({ useAuthStore: (sel) => sel({ auth: { user: { id: 1 } } }) }));
const mockHas = jest.fn();
const mockGrant = jest.fn();
jest.mock("@/utils/smartEntry/voiceConsent", () => ({
  hasVoiceConsent: (...a) => mockHas(...a),
  grantVoiceConsent: (...a) => mockGrant(...a),
}));

import VoiceControls from "./VoiceControls";

const makeVoice = (over = {}) => ({
  available: true,
  active: false,
  status: "idle",
  start: jest.fn(),
  stop: jest.fn(),
  clearProblem: jest.fn(),
  ...over,
});

beforeEach(() => {
  mockHas.mockReset();
  mockGrant.mockReset();
});

test("two quick taps while consent is being read start dictation once", async () => {
  let resolve;
  mockHas.mockImplementation(() => new Promise((r) => (resolve = r)));
  const voice = makeVoice();
  const s = render(<VoiceControls voice={voice} text="" />);
  fireEvent.press(s.getByTestId("voice-mic"));
  fireEvent.press(s.getByTestId("voice-mic"));
  await act(async () => resolve(true));
  expect(mockHas).toHaveBeenCalledTimes(1);
  expect(voice.start).toHaveBeenCalledTimes(1);
});

test("an unreadable consent store asks for consent (no unhandled rejection); a failed save still records", async () => {
  mockHas.mockRejectedValue(new Error("storage"));
  mockGrant.mockRejectedValue(new Error("storage"));
  const voice = makeVoice();
  const s = render(<VoiceControls voice={voice} text="" />);
  await act(async () => fireEvent.press(s.getByTestId("voice-mic")));
  const consent = s.getByTestId("voice-consent");
  expect(consent.props.contentContainerStyle.paddingTop).toBe(64);
  await act(async () => fireEvent.press(s.getByTestId("voice-consent-allow")));
  expect(voice.start).toHaveBeenCalledTimes(1);
});

test("Open settings swallows a rejected openSettings", async () => {
  const spy = jest.spyOn(Linking, "openSettings").mockRejectedValue(new Error("no activity"));
  const s = render(<VoiceControls voice={makeVoice({ problem: "permission" })} text="" />);
  await act(async () => fireEvent.press(s.getByTestId("voice-open-settings")));
  expect(spy).toHaveBeenCalled();
  spy.mockRestore();
});

test("recorded voice: its own consent (naming the provider), a countdown, and the mic waits while the text comes back", async () => {
  mockHas.mockResolvedValue(false);
  mockGrant.mockResolvedValue();
  const voice = makeVoice({ mode: "recorded" });
  const s = render(<VoiceControls voice={voice} text="" provider="deepgram" />);
  await act(async () => fireEvent.press(s.getByTestId("voice-mic")));
  expect(mockHas).toHaveBeenCalledWith(1, "recorded");
  expect(s.getByTestId("voice-consent")).toBeTruthy();
  expect(s.queryAllByText(/Deepgram/).length).toBeGreaterThan(0);
  await act(async () => fireEvent.press(s.getByTestId("voice-consent-allow")));
  expect(mockGrant).toHaveBeenCalledWith(1, "recorded");
  expect(voice.start).toHaveBeenCalledTimes(1);

  s.rerender(<VoiceControls voice={makeVoice({ mode: "recorded", status: "listening", listening: true, active: true, secondsLeft: 12 })} text="" />);
  expect(s.queryAllByText(/12/).length).toBeGreaterThan(0);
  s.rerender(<VoiceControls voice={makeVoice({ mode: "recorded", status: "transcribing", active: true })} text="" />);
  expect(s.getByTestId("voice-mic").props.accessibilityState?.disabled).toBe(true);
});
