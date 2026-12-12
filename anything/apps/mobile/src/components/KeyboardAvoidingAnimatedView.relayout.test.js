import React from "react";
import { Keyboard, Platform, StyleSheet, Text } from "react-native";
import { fireEvent, render } from "@testing-library/react-native";

// Plain shared values: the padding is read straight from the last value set.
jest.mock("react-native-reanimated", () => {
  const { View } = require("react-native");
  return {
    __esModule: true,
    default: { View },
    useSharedValue: (initial) => require("react").useRef({ value: initial }).current,
    withTiming: (value) => value,
    useAnimatedStyle: (fn) => fn(),
  };
});

import KeyboardAvoidingAnimatedView from "./KeyboardAvoidingAnimatedView";

// QA 2026-12-12 R2-05: on a tab screen the bottom tab bar hides once the keyboard is up, so the
// view grows AFTER keyboardDidShow and the padding measured then fell short by the tab bar's height
// ("Guardar cambios" under the keyboard on Editar perfil). A frame change while the keyboard is up
// must re-measure.
test("re-measures the keyboard padding when its frame grows while the keyboard is up", () => {
  const originalOS = Platform.OS;
  Platform.OS = "android";
  const handlers = {};
  const spy = jest.spyOn(Keyboard, "addListener").mockImplementation((name, cb) => {
    handlers[name] = cb;
    return { remove: jest.fn() };
  });
  const tree = () => (
    <KeyboardAvoidingAnimatedView behavior="padding" testID="kav">
      <Text>form</Text>
    </KeyboardAvoidingAnimatedView>
  );
  const utils = render(tree());
  const layout = (height) =>
    fireEvent(utils.getByTestId("kav"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 360, height } },
    });
  const padding = () => {
    utils.rerender(tree());
    return StyleSheet.flatten(utils.getByTestId("kav").props.style).paddingBottom;
  };

  layout(560); // tab bar (80) still showing
  handlers.keyboardDidShow({ duration: 0, endCoordinates: { screenY: 360, height: 280 } });
  expect(padding()).toBe(200);
  layout(640); // the tab bar hid for the keyboard
  expect(padding()).toBe(280);
  handlers.keyboardDidHide({});
  layout(560);
  expect(padding()).toBe(0);

  utils.unmount();
  spy.mockRestore();
  Platform.OS = originalOS;
});
