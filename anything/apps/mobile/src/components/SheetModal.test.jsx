// The dim layer behind a slide-up sheet is drawn by SheetModal and fades on its own (Tats, 2026-12-12), instead of
// RN's "slide" moving it up with the sheet as a hard-edged block.
import React from "react";
import { Modal, Text } from "react-native";
import { render } from "@testing-library/react-native";
import { SheetModal } from "./SheetModal";

const flat = (style) => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));

describe("SheetModal", () => {
  it("draws its own dim layer for a transparent slide sheet and opens the Modal without RN's slide", () => {
    const { getByTestId, getByText, UNSAFE_getByType } = render(
      <SheetModal visible transparent animationType="slide" onRequestClose={jest.fn()}>
        <Text>sheet</Text>
      </SheetModal>,
    );
    expect(getByText("sheet")).toBeTruthy();
    const modal = UNSAFE_getByType(Modal);
    expect(modal.props.animationType).toBe("none");
    expect(modal.props.transparent).toBe(true);
    expect(flat(getByTestId("sheet-modal-dim").props.style).backgroundColor).toBe("rgba(59, 36, 27, 0.45)");
  });

  it("hides the content when closed", () => {
    const { queryByText, rerender } = render(
      <SheetModal visible transparent animationType="slide">
        <Text>sheet</Text>
      </SheetModal>,
    );
    rerender(
      <SheetModal visible={false} transparent animationType="slide">
        <Text>sheet</Text>
      </SheetModal>,
    );
    expect(queryByText("sheet")).toBeNull();
  });

  it("passes any other Modal straight through", () => {
    const { UNSAFE_getByType, queryByTestId } = render(
      <SheetModal visible animationType="fade" transparent>
        <Text>x</Text>
      </SheetModal>,
    );
    expect(UNSAFE_getByType(Modal).props.animationType).toBe("fade");
    expect(queryByTestId("sheet-modal-dim")).toBeNull();
  });
});
