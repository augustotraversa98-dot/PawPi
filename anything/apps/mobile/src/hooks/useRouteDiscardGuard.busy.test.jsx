// Night run 7 (R7-2-01): Android Back while a route form is saving must not leave the screen.
// Before, Back (+ "Discard") left mid-save and the save's own router.back() then popped the screen
// underneath as well (or closed the app when the form was the only screen).
import React from "react";
import { Alert, Text } from "react-native";
import { render } from "@testing-library/react-native";

const mockListeners = {};
const mockNavigation = {
  addListener: jest.fn((name, fn) => {
    mockListeners[name] = fn;
    return () => delete mockListeners[name];
  }),
  dispatch: jest.fn(),
  setOptions: jest.fn(),
};
jest.mock("expo-router", () => ({ useNavigation: () => mockNavigation }));

import useRouteDiscardGuard from "./useRouteDiscardGuard";

let api;
function Host({ dirty, busy }) {
  api = useRouteDiscardGuard(dirty, (k) => k, { busy });
  return <Text>form</Text>;
}

const leave = () => {
  const event = { preventDefault: jest.fn(), data: { action: { type: "GO_BACK" } } };
  mockListeners.beforeRemove(event);
  return event;
};

let alertSpy;
beforeEach(() => {
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  mockNavigation.setOptions.mockClear();
});
afterEach(() => alertSpy.mockRestore());

test("busy: Back is ignored silently (no prompt, no leave), and the iOS swipe is off", () => {
  render(<Host dirty busy />);
  const event = leave();
  expect(event.preventDefault).toHaveBeenCalled();
  expect(alertSpy).not.toHaveBeenCalled();
  expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });
});

test("busy with a clean form still holds the screen", () => {
  render(<Host dirty={false} busy />);
  expect(leave().preventDefault).toHaveBeenCalled();
});

test("the save's own navigation (allowLeave) passes even while busy", () => {
  render(<Host dirty busy />);
  api.allowLeave();
  expect(leave().preventDefault).not.toHaveBeenCalled();
});

test("once the save ends, a dirty form asks again and a clean one leaves", () => {
  const { rerender } = render(<Host dirty busy />);
  rerender(<Host dirty busy={false} />);
  expect(leave().preventDefault).toHaveBeenCalled();
  expect(alertSpy).toHaveBeenCalledTimes(1);
  rerender(<Host dirty={false} busy={false} />);
  expect(leave().preventDefault).not.toHaveBeenCalled();
  expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
});

test("without options it behaves as before (not busy)", () => {
  function Plain() {
    useRouteDiscardGuard(false, (k) => k);
    return null;
  }
  render(<Plain />);
  expect(leave().preventDefault).not.toHaveBeenCalled();
});
