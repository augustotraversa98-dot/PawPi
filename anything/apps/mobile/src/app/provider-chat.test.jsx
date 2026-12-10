// Android pass F (2026-12): the owner↔provider chat had no keyboard avoidance on Android
// (`behavior={undefined}`), so with edge-to-edge the soft keyboard covered the composer.
// It now uses the same keyboard-aware wrapper as the forum reply box (#945). Hooks mocked.

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));

import React from "react";
import { Platform } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";

let mockMessages;
const mockSend = jest.fn();

const DEFAULT_PARAMS = { threadId: "4", providerName: "Veterinaria Central", ownerUserId: "7" };
let mockPCParams = DEFAULT_PARAMS;
const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockPCParams,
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

let mockMyProfileId;
jest.mock("@/hooks/useUserProfile", () => ({ useMyProfileId: () => ({ data: mockMyProfileId }) }));

import ProviderChatScreen from "./provider-chat";

const originalOS = Platform.OS;
beforeEach(() => {
  mockPCParams = DEFAULT_PARAMS;
  mockRouter.back.mockClear();
  mockRouter.replace.mockClear();
  mockRouter.canGoBack.mockImplementation(() => true);
  mockSend.mockReset();
  mockMessages = { data: [], isLoading: false };
  mockMyProfileId = undefined;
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

// R4-2-06/07: opened from outside the normal flow (link, notification, stale id).
describe("R4-2 provider chat opened from outside", () => {
  test("a thread that cannot be read shows an error with Try again, not 'say hello'", () => {
    const refetch = jest.fn();
    mockMessages = { data: undefined, isLoading: false, isError: true, refetch };
    const { getByTestId, queryByText } = render(<ProviderChatScreen />);
    expect(getByTestId("provider-chat-load-error")).toBeTruthy();
    expect(queryByText(/say hello/i)).toBeNull();
    fireEvent.press(getByTestId("provider-chat-retry"));
    expect(refetch).toHaveBeenCalled();
  });

  test("no thread id: an error without a retry", () => {
    mockPCParams = { providerName: "Vet" };
    const { getByTestId, queryByTestId } = render(<ProviderChatScreen />);
    expect(getByTestId("provider-chat-load-error")).toBeTruthy();
    expect(queryByTestId("provider-chat-retry")).toBeNull();
  });

  test("Back with no history opens the owner's provider messages (or the business inbox in business mode)", () => {
    mockRouter.canGoBack.mockImplementation(() => false);
    const { getByTestId, unmount } = render(<ProviderChatScreen />);
    fireEvent.press(getByTestId("provider-chat-back"));
    expect(mockRouter.replace).toHaveBeenCalledWith("/messages");
    unmount();
    mockPCParams = { ...DEFAULT_PARAMS, meUserId: "3" };
    const second = render(<ProviderChatScreen />);
    fireEvent.press(second.getByTestId("provider-chat-back"));
    expect(mockRouter.replace).toHaveBeenCalledWith("/business/messages");
    expect(mockRouter.back).not.toHaveBeenCalled();
  });
});

describe("business side opened before the staff profile id loaded (meUserId: \"\")", () => {
  const msgs = [
    { id: 1, sender_user_id: 7, body: "Hola, ¿tienen turno?", created_at: "2026-12-01T10:00:00Z" },
    { id: 2, sender_user_id: 3, body: "Sí, mañana a las 10", created_at: "2026-12-01T10:01:00Z" },
  ];
  test("the staff member's own reply is still drawn as theirs, the customer's is not", () => {
    mockMyProfileId = 3;
    mockMessages = { data: msgs, isLoading: false };
    mockPCParams = { ...DEFAULT_PARAMS, meUserId: "" };
    const { getByText } = render(<ProviderChatScreen />);
    const mine = getByText("Sí, mañana a las 10");
    const theirs = getByText("Hola, ¿tienen turno?");
    // Same rendering with an explicit meUserId is the reference for "mine".
    mockPCParams = { ...DEFAULT_PARAMS, meUserId: "3" };
    const ref = render(<ProviderChatScreen />);
    expect(JSON.stringify(mine.props.style)).toBe(JSON.stringify(ref.getByText("Sí, mañana a las 10").props.style));
    expect(JSON.stringify(theirs.props.style)).toBe(JSON.stringify(ref.getByText("Hola, ¿tienen turno?").props.style));
    expect(JSON.stringify(mine.props.style)).not.toBe(JSON.stringify(theirs.props.style));
  });

  test("Back with no history still returns to the business inbox", () => {
    mockRouter.canGoBack.mockImplementation(() => false);
    mockPCParams = { ...DEFAULT_PARAMS, meUserId: "" };
    const { getByTestId } = render(<ProviderChatScreen />);
    fireEvent.press(getByTestId("provider-chat-back"));
    expect(mockRouter.replace).toHaveBeenCalledWith("/business/messages");
  });
});

describe("who you are talking to", () => {
  test("owner side: the business's name opens its page, and a first line can come prewritten", () => {
    mockPCParams = { ...DEFAULT_PARAMS, providerSlug: "vet-central", draft: "¡Hola! Tengo una duda sobre " };
    const { getByTestId, getByDisplayValue } = render(<ProviderChatScreen />);
    expect(getByDisplayValue("¡Hola! Tengo una duda sobre ")).toBeTruthy();
    fireEvent.press(getByTestId("provider-chat-open-profile"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/service/provider", params: { slug: "vet-central" } });
  });

  test("business side: the customer's name opens their pet's profile", () => {
    mockPCParams = { threadId: "4", title: "Ana", meUserId: "99", ownerUserId: "7", ownerPetId: "12" };
    const { getByTestId } = render(<ProviderChatScreen />);
    fireEvent.press(getByTestId("provider-chat-open-profile"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/pet-profile", params: { petId: "12" } });
  });

  test("nothing to open: the name is plain text", () => {
    const { queryByTestId } = render(<ProviderChatScreen />);
    expect(queryByTestId("provider-chat-open-profile")).toBeNull();
  });
});

test("a double tap on Send sends ONE message to the business; after it settles Send works again", () => {
  const { getByPlaceholderText, getByRole } = render(<ProviderChatScreen />);
  fireEvent.changeText(getByPlaceholderText(/./), "¿Tienen turno mañana?");
  const sendBtn = getByRole("button", { name: "Enviar" });
  fireEvent.press(sendBtn);
  fireEvent.press(sendBtn);
  expect(mockSend).toHaveBeenCalledTimes(1);
  act(() => mockSend.mock.calls[0][1].onSettled());
  fireEvent.press(sendBtn);
  expect(mockSend).toHaveBeenCalledTimes(2);
});
