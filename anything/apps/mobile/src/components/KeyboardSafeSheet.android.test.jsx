// QA night 2026-12-05 (Android 16, BlueStacks) N-44: with the keyboard up, the pinned Save / Next footer of
// every KeyboardSafeSheet form sat under the keyboard (Add a dog: Guardar laid out at y 1766-1834 px while the
// keyboard covered 1130-1920). The sheet assumed Android resizes the window for the keyboard (adjustResize);
// an edge-to-edge app (targetSdk 35+, ours is 36) is not resized. The sheet now measures its own frame
// and lifts itself by the part the keyboard really covers: 0 on a phone whose window did resize.

import React from "react";
import { Keyboard, Platform, Text, TextInput } from "react-native";
import { render, act, fireEvent } from "@testing-library/react-native";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }),
}));

import KeyboardSafeSheet from "./KeyboardSafeSheet";

const flat = (style) =>
  Array.isArray(style) ? Object.assign({}, ...style.flat(5).filter(Boolean)) : style || {};

const originalOS = Platform.OS;
let handlers;
let addSpy;
beforeEach(() => {
  Platform.OS = "android";
  handlers = {};
  addSpy = jest.spyOn(Keyboard, "addListener").mockImplementation((name, cb) => {
    handlers[name] = cb;
    return { remove: () => {} };
  });
});
afterEach(() => {
  addSpy.mockRestore();
  Platform.OS = originalOS;
});

// Android emits keyboardDid*, never keyboardWill*.
const openKeyboard = (screenY) =>
  act(() => {
    handlers.keyboardDidShow?.({ endCoordinates: { screenY, height: 640 - screenY } });
  });
const closeKeyboard = () => act(() => handlers.keyboardDidHide?.({}));
const layoutRoot = (utils, height, y = 0) =>
  fireEvent(utils.getByTestId("keyboard-sheet-root"), "layout", {
    nativeEvent: { layout: { x: 0, y, width: 360, height } },
  });

function renderSheet(props = {}) {
  return render(
    <KeyboardSafeSheet visible onRequestClose={jest.fn()} footer={<Text>SAVE</Text>} {...props}>
      <TextInput testID="field" />
    </KeyboardSafeSheet>,
  );
}

const rootPadding = (utils) => flat(utils.getByTestId("keyboard-sheet-root").props.style).paddingBottom;
const surfaceHeight = (utils) => flat(utils.getByTestId("keyboard-sheet-surface").props.style).height;

describe("KeyboardSafeSheet on Android", () => {
  it("edge-to-edge (window not resized): lifts the sheet so the footer sits on the keyboard", () => {
    const utils = renderSheet();
    layoutRoot(utils, 640);
    expect(rootPadding(utils)).toBe(0);
    expect(surfaceHeight(utils)).toBe("90%");

    openKeyboard(376);
    expect(rootPadding(utils)).toBe(264);
    // The sheet takes the room between the status bar and the keyboard, a definite height.
    expect(typeof surfaceHeight(utils)).toBe("number");
    expect(surfaceHeight(utils)).toBeLessThanOrEqual(640 - 264 - 24);

    closeKeyboard();
    expect(rootPadding(utils)).toBe(0);
    expect(surfaceHeight(utils)).toBe("90%");
  });

  it("a phone that still resizes the window gets no extra lift (never lifted twice)", () => {
    const utils = renderSheet();
    layoutRoot(utils, 640);
    openKeyboard(376);
    // The window shrinks to the keyboard's top edge; the root re-lays out at that height.
    layoutRoot(utils, 376);
    expect(rootPadding(utils)).toBe(0);
    expect(surfaceHeight(utils)).toBe("90%");
  });

  it("the full-screen variant is lifted the same way", () => {
    const utils = renderSheet({ variant: "screen" });
    layoutRoot(utils, 640);
    openKeyboard(400);
    expect(rootPadding(utils)).toBe(240);
  });

  it("before the first layout it adds nothing (no guess)", () => {
    const utils = renderSheet();
    openKeyboard(376);
    expect(rootPadding(utils)).toBe(0);
  });
});
