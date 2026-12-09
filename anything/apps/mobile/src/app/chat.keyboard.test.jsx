// Night run 2 (area G) — composers and the soft keyboard:
//  R2-G-03: owner DMs use the device-verified KeyboardAvoidingAnimatedView (the RN
//           KeyboardAvoidingView had keyboardVerticalOffset = insets.top + 60 on top of a frame
//           already measured below the header → the box floated ~100pt above the keyboard).
//  R2-G-02 (round-1 F-11): with the keyboard up the nav-bar inset is not added under the box.
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));

import React from "react";
import { StyleSheet } from "react-native";
import { render } from "@testing-library/react-native";

let mockKeyboardVisible = false;
jest.mock("@/hooks/useKeyboardMetrics", () => ({
  __esModule: true,
  default: () => ({ keyboardVisible: mockKeyboardVisible, keyboardOverlap: 0 }),
}));
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => ({ threadId: "5", otherUserId: "9", otherName: "Ana", providerName: "Vet" }),
}));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props) => <View {...props} /> };
});
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 48, left: 0, right: 0 }),
}));
jest.mock("expo-image-picker", () => ({ launchImageLibraryAsync: jest.fn(), MediaTypeOptions: { Images: "Images" } }));
jest.mock("@/utils/useUpload", () => ({ __esModule: true, default: () => [jest.fn(), { loading: false }] }));
jest.mock("@/hooks/useDMs", () => ({
  useDMMessages: () => ({ data: [], isLoading: false }),
  useSendDM: () => ({ mutate: jest.fn(), isPending: false }),
  useMarkDMRead: () => ({ mutate: jest.fn() }),
  useStartDM: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock("@/hooks/useUserProfile", () => ({ useMyProfileId: () => ({ data: undefined }) }));
jest.mock("@/hooks/useProviders", () => ({
  useThreadMessages: () => ({ data: [], isLoading: false }),
  useSendMessage: () => ({ mutate: jest.fn(), isPending: false }),
  useMarkThreadRead: () => ({ mutate: jest.fn() }),
}));

import ChatScreen from "./chat";
import ProviderChatScreen from "./provider-chat";

// The bottom padding of the composer bar = the nearest ancestor of the input with paddingBottom.
function composerPaddingBottom(input) {
  let node = input.parent;
  while (node) {
    const pb = StyleSheet.flatten(node.props?.style)?.paddingBottom;
    if (typeof pb === "number") return pb;
    node = node.parent;
  }
  return undefined;
}


describe.each([
  ["chat", ChatScreen],
  ["provider-chat", ProviderChatScreen],
])("%s composer", (name, Screen) => {
  const findInput = (utils) => utils.UNSAFE_getAllByType(require("react-native").TextInput)[0];

  it("keeps the nav-bar inset under the box when the keyboard is down", () => {
    mockKeyboardVisible = false;
    const utils = render(<Screen />);
    expect(composerPaddingBottom(findInput(utils))).toBeGreaterThanOrEqual(48);
  });

  it("drops the nav-bar inset while the keyboard is up (no gap above the keyboard)", () => {
    mockKeyboardVisible = true;
    const utils = render(<Screen />);
    expect(composerPaddingBottom(findInput(utils))).toBeLessThan(48);
  });
});

test("owner DMs use the keyboard-aware animated wrapper (no double header offset)", () => {
  mockKeyboardVisible = false;
  const { getByTestId } = render(<ChatScreen />);
  const kav = getByTestId("chat-keyboard-view");
  expect(kav.props.keyboardVerticalOffset ?? 0).toBe(0);
});
