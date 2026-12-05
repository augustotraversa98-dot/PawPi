// Android pass (H-08 / round-2 J): the report sheet clears the 3-button nav bar in an edge-to-edge Modal,
// and Android Back on the reason list returns to the actions instead of closing the whole menu. Spanish.
import React from "react";
import { Modal, StyleSheet } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";

jest.mock("@/hooks/useModeration", () => ({ reportContent: jest.fn(), blockUser: jest.fn() }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 48, left: 0, right: 0 }),
}));

import { ModerationMenu } from "./ModerationMenu";
import { SPACING } from "@/constants/theme";

test("sheet padding includes the bottom inset; Back on reasons goes back to the actions", () => {
  const s = render(<ModerationMenu targetType="post" targetId={5} authorUserId={9} />);
  fireEvent.press(s.getByLabelText("Más opciones"));
  const modal = s.UNSAFE_getByType(Modal);
  const sheet = modal.findAll((n) => StyleSheet.flatten(n.props?.style)?.borderTopLeftRadius != null)[0];
  expect(StyleSheet.flatten(sheet.props.style).paddingBottom).toBe(SPACING.xl + 48);

  fireEvent.press(s.getByLabelText("Reportar"));
  act(() => s.UNSAFE_getByType(Modal).props.onRequestClose());
  expect(s.UNSAFE_getByType(Modal).props.visible).toBe(true);
  expect(s.getByLabelText("Reportar")).toBeTruthy();
  act(() => s.UNSAFE_getByType(Modal).props.onRequestClose());
  expect(s.UNSAFE_getByType(Modal).props.visible).toBe(false);
});
