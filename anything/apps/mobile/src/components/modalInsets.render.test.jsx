// Edge-to-edge insets for hand-rolled bottom sheets (night run 3, R3-2: R2-G-16 follow-up).
// On Android SDK 54 every RN <Modal> draws under the navigation bar, so the last row of a bottom
// sheet must be padded by the nav-bar inset. The guard (modalInsets.guard.test.js) pins the rule
// across src/; these render the real sheets to check the padding actually lands.
import React from "react";
import { Platform, StyleSheet } from "react-native";
import { render } from "@testing-library/react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/hooks/useShareStats", () => ({ useShareStats: () => ({ data: null }) }));
jest.mock("@/components/Feed/ShareCardButton", () => ({ ShareCardButton: () => null }));

import { ShareCardDeck } from "./Feed/ShareCardDeck";
import FeedingRoutineModal from "./Health/Reminders/FeedingRoutineModal";

const NAV_BAR = { top: 32, bottom: 48, left: 0, right: 0 };
const withInsets = (ui, insets = NAV_BAR) => (
  <SafeAreaInsetsContext.Provider value={insets}>{ui}</SafeAreaInsetsContext.Provider>
);
const flat = (node) => StyleSheet.flatten(node.props.style);

afterEach(() => {
  Platform.OS = "ios";
});

describe("ShareCardDeck bottom sheet", () => {
  it("pads the sheet by the nav-bar inset (3-button nav, 48dp)", () => {
    Platform.OS = "android";
    const { getByTestId } = render(withInsets(<ShareCardDeck visible onClose={() => {}} petId={1} />));
    expect(flat(getByTestId("share-deck-sheet")).paddingBottom).toBe(20 + 48);
  });

  it("keeps the original 20pt with no insets (no SafeAreaProvider)", () => {
    const { getByTestId } = render(<ShareCardDeck visible onClose={() => {}} petId={1} />);
    expect(flat(getByTestId("share-deck-sheet")).paddingBottom).toBe(20);
  });
});

describe("FeedingRoutineModal meal-count sheet", () => {
  const sheetPadding = (tree) => {
    // The sheet surface is the View with the 24pt top radius.
    const surface = tree
      .UNSAFE_queryAllByType(require("react-native").View)
      .find((v) => flat(v)?.borderTopLeftRadius === 24);
    return flat(surface).paddingBottom;
  };

  it("clears a 48dp nav bar on Android", () => {
    Platform.OS = "android";
    const tree = render(
      withInsets(<FeedingRoutineModal visible onClose={() => {}} onSave={() => {}} petName="Mango" />),
    );
    expect(sheetPadding(tree)).toBe(48 + 16);
  });

  it("keeps the 40pt minimum when the inset is small (gesture nav / no insets)", () => {
    const tree = render(
      withInsets(<FeedingRoutineModal visible onClose={() => {}} onSave={() => {}} petName="Mango" />, {
        top: 0,
        bottom: 16,
        left: 0,
        right: 0,
      }),
    );
    expect(sheetPadding(tree)).toBe(40);
  });
});
