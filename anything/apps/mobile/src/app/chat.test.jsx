// Owner↔owner conversation on real data (ticket 2.27): the DM hooks + upload are mocked
// so this isolates message rendering (alignment by sender), send, and mark-read on open.


// Resolve t() against the real English catalog so assertions read real copy.
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());

import React from "react";
import { render, fireEvent, act, waitFor } from "@testing-library/react-native";

let mockMessages;
let mockParams = { threadId: "5", otherUserId: "9", otherName: "Jane Doe", otherAvatar: "" };
const mockSend = jest.fn();
const mockMarkRead = jest.fn();
const mockStartDM = jest.fn();

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
}));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props) => <View {...props} /> };
});
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: jest.fn(),
  MediaTypeOptions: { Images: "Images" },
}));
jest.mock("@/utils/useUpload", () => ({
  __esModule: true,
  default: () => [jest.fn(), { loading: false }],
}));
jest.mock("@/hooks/useDMs", () => ({
  useDMMessages: () => mockMessages,
  useSendDM: () => ({ mutate: mockSend, isPending: false }),
  useMarkDMRead: () => ({ mutate: mockMarkRead }),
  useStartDM: () => ({ mutateAsync: mockStartDM }),
}));

import ChatScreen from "./chat";

beforeEach(() => {
  mockParams = { threadId: "5", otherUserId: "9", otherName: "Jane Doe", otherAvatar: "" };
  mockStartDM.mockReset();
  mockSend.mockReset();
  mockMarkRead.mockReset();
  mockMessages = {
    data: [
      // API order is newest-first; the screen reverses for display.
      { id: 2, sender_user_id: 7, body: "Hi Jane", created_at: "2026-06-17T10:01:00Z" },
      { id: 1, sender_user_id: 9, body: "Hello there", created_at: "2026-06-17T10:00:00Z" },
    ],
    isLoading: false,
  };
});

test("renders both sides' messages and marks the thread read on open", () => {
  const { getByText } = render(<ChatScreen />);
  expect(getByText("Hello there")).toBeTruthy(); // from the other user (9)
  expect(getByText("Hi Jane")).toBeTruthy(); // mine (sender 7 != other 9)
  expect(getByText("Jane Doe")).toBeTruthy(); // header
  expect(mockMarkRead).toHaveBeenCalledWith("5");
});

test("sending a message calls the send mutation with the text", () => {
  const { getByPlaceholderText, UNSAFE_getAllByType } = render(<ChatScreen />);
  const input = getByPlaceholderText("Send a message…");
  fireEvent.changeText(input, "How are you?");
  fireEvent(input, "submitEditing");
  expect(mockSend).toHaveBeenCalledWith(
    { body: "How are you?" },
    expect.any(Object),
  );
});

test("empty conversation shows a prompt to start", () => {
  mockMessages = { data: [], isLoading: false };
  const { getByText } = render(<ChatScreen />);
  expect(getByText("Say hello to start the conversation.")).toBeTruthy();
});

// Perf audit 2026-10-23 (F8.2): the "Message" buttons push /chat WITHOUT a threadId; the chat screen gets-or-creates it.
test("opened without a threadId: starts the 1:1 thread itself, spinner meanwhile, then marks it read", async () => {
  mockParams = { otherUserId: "9", otherName: "Jane Doe", otherAvatar: "" };
  let resolveStart;
  mockStartDM.mockReturnValue(new Promise((r) => (resolveStart = r)));
  const { queryByText } = render(<ChatScreen />);

  expect(mockStartDM).toHaveBeenCalledWith({ otherUserId: "9" });
  expect(queryByText("Say hello to start the conversation.")).toBeNull();
  expect(mockMarkRead).not.toHaveBeenCalled(); // no thread yet

  await act(async () => resolveStart({ thread: { id: 77 } }));
  expect(mockMarkRead).toHaveBeenCalledWith("77");
});

test("opened without a threadId and the thread cannot be started: a message, not an endless spinner", async () => {
  mockParams = { otherUserId: "9", otherName: "Jane Doe", otherAvatar: "" };
  mockStartDM.mockRejectedValue(new Error("nope"));
  const { findByText } = render(<ChatScreen />);
  expect(await findByText("Something went wrong. Please try again.")).toBeTruthy();
});

test("a thread that could not be started offers Retry, which tries again and opens the chat", async () => {
  mockParams = { otherUserId: "9", otherName: "Jane Doe", otherAvatar: "" };
  mockStartDM.mockReset();
  mockStartDM.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ thread: { id: 78 } });
  const { findByTestId } = render(<ChatScreen />);
  const retry = await findByTestId("chat-retry");
  await act(async () => fireEvent.press(retry));
  expect(mockStartDM).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(mockMarkRead).toHaveBeenCalledWith("78"));
});

test("opened WITH a threadId: no thread request", () => {
  render(<ChatScreen />);
  expect(mockStartDM).not.toHaveBeenCalled();
});

// Android pass F (2026-12): a refused/failed send used to do nothing at all.
test("a failed send shows an error and keeps the draft", () => {
  const { Alert } = require("react-native");
  const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByPlaceholderText } = render(<ChatScreen />);
  const input = getByPlaceholderText("Send a message…");
  fireEvent.changeText(input, "Are you there?");
  fireEvent(input, "submitEditing");
  const [, opts] = mockSend.mock.calls[0];
  act(() => opts.onError(new Error("Failed to send message")));
  expect(alertSpy).toHaveBeenCalledTimes(1);
  expect(input.props.value).toBe("Are you there?");
  alertSpy.mockRestore();
});

// Android pass F-07: the icon-only attach button is a labelled button.
test("the attach-photo button is labelled for TalkBack", () => {
  const { getByRole } = render(<ChatScreen />);
  expect(getByRole("button", { name: "Attach a photo" })).toBeTruthy();
});

// R4-2-06/07: opened from outside the normal flow (link, notification, stale id).
describe("R4-2 chat opened from outside", () => {
  beforeEach(() => {
    mockRouter.back.mockClear();
    mockRouter.replace.mockClear();
    mockRouter.canGoBack.mockImplementation(() => true);
  });

  test("a thread that cannot be read shows an error with Try again, not 'say hello'", () => {
    const refetch = jest.fn();
    mockMessages = { data: undefined, isLoading: false, isError: true, refetch };
    const { getByTestId, queryByText } = render(<ChatScreen />);
    expect(getByTestId("chat-load-error")).toBeTruthy();
    expect(queryByText(/say hello/i)).toBeNull();
    fireEvent.press(getByTestId("chat-retry"));
    expect(refetch).toHaveBeenCalled();
  });

  test("a link with neither a thread nor a person shows an error instead of spinning forever", () => {
    mockParams = {};
    mockMessages = { data: undefined, isLoading: false };
    const { getByTestId } = render(<ChatScreen />);
    expect(getByTestId("chat-load-error")).toBeTruthy();
    expect(mockStartDM).not.toHaveBeenCalled();
  });

  test("Back with no history opens Messages; with history it goes back", () => {
    const { getByTestId } = render(<ChatScreen />);
    fireEvent.press(getByTestId("chat-back"));
    expect(mockRouter.back).toHaveBeenCalled();
    mockRouter.canGoBack.mockImplementation(() => false);
    fireEvent.press(getByTestId("chat-back"));
    expect(mockRouter.replace).toHaveBeenCalledWith("/messages");
  });
});

test("the person's name opens their pet's profile; without one it stays plain text", () => {
  mockParams = { ...mockParams, otherPetId: "31" };
  const { getByTestId, unmount } = render(<ChatScreen />);
  fireEvent.press(getByTestId("chat-open-profile"));
  expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/pet-profile", params: { petId: "31" } });
  unmount();
  mockParams = { threadId: "5", otherUserId: "9", otherName: "Jane Doe", otherAvatar: "" };
  expect(render(<ChatScreen />).queryByTestId("chat-open-profile")).toBeNull();
});

test("a double tap on Send sends ONE message; after it settles the next tap sends again", () => {
  const { getByPlaceholderText, getByRole } = render(<ChatScreen />);
  fireEvent.changeText(getByPlaceholderText("Send a message…"), "On my way");
  const sendBtn = getByRole("button", { name: "Send" });
  // Both taps land before the re-render that would disable the button (isPending stays false in this mock).
  fireEvent.press(sendBtn);
  fireEvent.press(sendBtn);
  expect(mockSend).toHaveBeenCalledTimes(1);
  // The first send finishes (here: fails, the draft stays) → Send works again.
  act(() => mockSend.mock.calls[0][1].onSettled());
  fireEvent.press(sendBtn);
  expect(mockSend).toHaveBeenCalledTimes(2);
});

// Anti-phishing (src/utils/paymentSafety.js): a card number never leaves the phone, and a message that asks for a card,
// password or code gets a warning under it.
test("a card number in the draft shows the safety hint and is not sent", () => {
  const { getByPlaceholderText, getByTestId, queryByTestId, getByText } = render(<ChatScreen />);
  const input = getByPlaceholderText("Send a message…");
  expect(queryByTestId("chat-safety-card-blocked")).toBeNull();
  fireEvent.changeText(input, "4111 1111 1111 1111");
  expect(getByTestId("chat-safety-card-blocked")).toBeTruthy();
  expect(getByText(/Card numbers can't be sent in chat/)).toBeTruthy();
  fireEvent(input, "submitEditing");
  expect(mockSend).not.toHaveBeenCalled();
});

test("a received message asking for a code gets a warning; my own message and ordinary ones do not", () => {
  mockMessages = {
    data: [
      { id: 3, sender_user_id: 7, body: "What's your password?", created_at: "2026-06-17T10:02:00Z" },
      { id: 2, sender_user_id: 9, body: "Pasame el código de verificación que te llegó", created_at: "2026-06-17T10:01:00Z" },
      { id: 1, sender_user_id: 9, body: "Hello there", created_at: "2026-06-17T10:00:00Z" },
    ],
    isLoading: false,
  };
  const { getAllByTestId } = render(<ChatScreen />);
  expect(getAllByTestId("chat-safety-scam-warning")).toHaveLength(1);
});
