import React from "react";
import { Keyboard, Text } from "react-native";
import { render } from "@testing-library/react-native";
import KeyboardRevealTarget, { REVEAL_DELAY_MS } from "./KeyboardRevealTarget";
import { ScrollRevealContext } from "./scrollRevealContext";

// QA 2026-12-12 R2-05: Carga rápida "Revisar" sat under the keyboard. The button asks the
// surrounding scroll view to bring it into view once the keyboard is up.
describe("KeyboardRevealTarget", () => {
  let handlers;
  let spy;
  beforeEach(() => {
    jest.useFakeTimers();
    handlers = {};
    spy = jest.spyOn(Keyboard, "addListener").mockImplementation((name, cb) => {
      handlers[name] = cb;
      return { remove: jest.fn() };
    });
  });
  afterEach(() => {
    spy.mockRestore();
    jest.useRealTimers();
  });

  it("reveals itself after the keyboard shows", () => {
    const reveal = jest.fn();
    render(
      <ScrollRevealContext.Provider value={{ reveal }}>
        <KeyboardRevealTarget testID="target">
          <Text>Revisar</Text>
        </KeyboardRevealTarget>
      </ScrollRevealContext.Provider>,
    );
    handlers.keyboardDidShow({ endCoordinates: { screenY: 360 } });
    expect(reveal).not.toHaveBeenCalled();
    jest.advanceTimersByTime(REVEAL_DELAY_MS);
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it("does nothing outside a KeyboardAwareScrollView", () => {
    const { getByText } = render(
      <KeyboardRevealTarget>
        <Text>Revisar</Text>
      </KeyboardRevealTarget>,
    );
    expect(getByText("Revisar")).toBeTruthy();
    expect(handlers.keyboardDidShow).toBeUndefined();
  });
});
