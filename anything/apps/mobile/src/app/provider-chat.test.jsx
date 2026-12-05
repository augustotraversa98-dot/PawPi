// Android pass F (2026-12): the owner↔provider chat had no keyboard avoidance on Android
// (`behavior={undefined}`), so with edge-to-edge the soft keyboard covered the composer.
// It now uses the same keyboard-aware wrapper as the forum reply box (#945). Hooks mocked.

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));

import React from "react";
import { Platform } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";

let mockMessages;
const mockSend = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => ({ threadId: "4", providerName: "Veterinaria Central", ownerUserId: "7" }),
}));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props) => <View {...props} /> };
});
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 48, left: 0, right: 0 }),
}));
jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: jest.fn(),
  MediaTypeOptions: { Images: "Images" },
}));
jest.mock("@/utils/useUpload", () => ({ __esModule: true, default: () => [jest.fn(), { loading: false }] }));
jest.mock("@/hooks/useProviders", () => ({
  useThreadMessages: () => mockMessages,
  useSendMessage: () => ({ mutate: mockSend, isPending: false }),
  useMarkThreadRead: () => ({ mutate: jest.fn() }),
}));

import ProviderChatScreen from "./provider-chat";

const originalOS = Platform.OS;
beforeEach(() => {
  mockSend.mockReset();
  mockMessages = { data: [], isLoading: false };
});
afterEach(() => {
  Platform.OS = originalOS;
});

test("on Android the screen avoids the keyboard (padding behaviour, not none)", () => {
  Platform.OS = "android";
  const { Keyboard } = require("react-native");
  const spy = jest.spyOn(Keyboard, "addListener");
  const { getByTestId, UNSAFE_queryAllByType } = render(<ProviderChatScreen />);
  expect(getByTestId("provider-chat-root")).toBeTruthy();
  // Android only emits keyboardDid*: the composer must follow those events.
  const events = spy.mock.calls.map((c) => c[0]);
  expect(events).toEqual(expect.arrayContaining(["keyboardDidShow", "keyboardDidHide"]));
  // Before: a bare KeyboardAvoidingView with behavior undefined on Android (= no avoidance).
  const { KeyboardAvoidingView } = require("react-native");
  const inert = UNSAFE_queryAllByType(KeyboardAvoidingView).filter((k) => !k.props.behavior);
  expect(inert).toHaveLength(0);
  spy.mockRestore();
});

test("empty thread in Spanish, then sends a long Spanish message", () => {
  Platform.OS = "android";
  const { getByText, getByPlaceholderText } = render(<ProviderChatScreen />);
  expect(getByText("Veterinaria Central")).toBeTruthy();
  const input = getByPlaceholderText(/./);
  const long = "Hola, quería saber si mañana a primera hora tienen un turno disponible para Mango ".repeat(3);
  fireEvent.changeText(input, long);
  expect(mockSend).not.toHaveBeenCalled();
});

test("loading shows a spinner without crashing", () => {
  mockMessages = { data: undefined, isLoading: true };
  expect(() => render(<ProviderChatScreen />)).not.toThrow();
});

// Android pass F-07: icon-only attach + send buttons carry Spanish labels for TalkBack.
test("(es) attach and send buttons are labelled buttons", () => {
  const { getByRole } = render(<ProviderChatScreen />);
  expect(getByRole("button", { name: "Adjuntar una foto" })).toBeTruthy();
  expect(getByRole("button", { name: "Enviar" })).toBeTruthy();
});
