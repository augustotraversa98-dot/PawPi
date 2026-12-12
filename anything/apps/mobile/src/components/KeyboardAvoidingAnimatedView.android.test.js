import React from "react";
import { Keyboard, Platform, Text } from "react-native";
import { render } from "@testing-library/react-native";
import KeyboardAvoidingAnimatedView from "./KeyboardAvoidingAnimatedView";

// A-01 (Android QA 2026-12-04): Android never emits keyboardWillShow/Hide, so the view never
// moved and the forum-thread reply box sat under the keyboard. It must listen to keyboardDid*
// on Android (and keep keyboardWill* on iOS, where Did* would lag the animation).
const events = (os) => {
  const original = Platform.OS;
  Platform.OS = os;
  const handlers = {};
  const addSpy = jest.spyOn(Keyboard, "addListener").mockImplementation((name, cb) => {
    handlers[name] = cb;
    return { remove: jest.fn() };
  });
  const utils = render(
    <KeyboardAvoidingAnimatedView behavior="padding" testID="kav">
      <Text>reply box</Text>
    </KeyboardAvoidingAnimatedView>,
  );
  return {
    handlers,
    utils,
    restore: () => {
      utils.unmount();
      addSpy.mockRestore();
      Platform.OS = original;
    },
  };
};

test("Android listens to keyboardDidShow / keyboardDidHide", () => {
  const { handlers, restore } = events("android");
  expect(Object.keys(handlers).sort()).toEqual(["keyboardDidHide", "keyboardDidShow"]);
  restore();
});

test("iOS keeps keyboardWillShow / keyboardWillHide", () => {
  const { handlers, restore } = events("ios");
  expect(Object.keys(handlers).sort()).toEqual(["keyboardWillHide", "keyboardWillShow"]);
  restore();
});

test("computeAvoidHeight never goes negative or NaN", () => {
  const { computeAvoidHeight } = require("./KeyboardAvoidingAnimatedView");
  expect(computeAvoidHeight({ y: 0, height: 640 }, 360)).toBe(280);
  expect(computeAvoidHeight({ y: 0, height: 300 }, 360)).toBe(0);
  expect(computeAvoidHeight(null, 360)).toBe(0);
  expect(computeAvoidHeight({ y: 0, height: 640 }, undefined)).toBe(0);
});
