import React from "react";
import { Platform, StyleSheet, Text } from "react-native";
import { render } from "@testing-library/react-native";
import KeyboardAvoidingAnimatedView from "./KeyboardAvoidingAnimatedView";

// QA night 2026-12-05 (Android, BlueStacks): with behavior "height" (the old Android default) the
// view was styled `height: 0` and lost its `flex`, so everything inside it disappeared: the
// dog-profile edit screen rendered blank, and the Services Category / Area pickers opened an
// invisible modal that blocked every tap until Back. It must keep the caller's layout.
const originalOS = Platform.OS;
afterEach(() => {
  Platform.OS = originalOS;
});

const styleOf = (props) => {
  const utils = render(
    <KeyboardAvoidingAnimatedView testID="kav" style={{ flex: 1, justifyContent: "flex-end" }} {...props}>
      <Text>sheet content</Text>
    </KeyboardAvoidingAnimatedView>,
  );
  const style = StyleSheet.flatten(utils.getByTestId("kav").props.style);
  utils.unmount();
  return style;
};

describe.each(["android", "ios"])("KeyboardAvoidingAnimatedView on %s", (os) => {
  beforeEach(() => {
    Platform.OS = os;
  });

  it.each([
    ["the default behavior", {}],
    ['behavior="height"', { behavior: "height" }],
    ['behavior="padding"', { behavior: "padding" }],
  ])("keeps the caller's flex and never collapses to zero height with %s", (_label, props) => {
    const style = styleOf(props);
    expect(style.flex).toBe(1);
    expect(style.height).toBeUndefined();
    expect(style.justifyContent).toBe("flex-end");
  });
});
