// Round-2 review of the clock-based walk timer (#949): edges around finishing, coming back to the app, very long
// walks and extending more than once. All with fake timers; AppState is driven through its listener.

import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";
import { Alert, AppState } from "react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});

import StartWalkModal from "./StartWalkModal";

const START = new Date("2030-03-01T10:00:00Z").getTime();
const MIN = 60 * 1000;
let appStateListener;

beforeEach(() => {
  jest.useFakeTimers({ now: START });
  appStateListener = null;
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, fn) => {
    appStateListener = fn;
    return { remove: jest.fn() };
  });
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const open = (walk = { durationMinutes: 30 }, onWalkComplete = jest.fn(), onClose = jest.fn()) => {
  const screen = render(
    <StartWalkModal visible walk={walk} petName="Mango" onClose={onClose} onWalkComplete={onWalkComplete} />,
  );
  return { ...screen, onWalkComplete, onClose };
};
const at = (ms) =>
  act(() => {
    jest.setSystemTime(START + ms);
    jest.advanceTimersByTime(1000);
  });

test("a double tap on Finish hands the walk over once", () => {
  const { getByTestId, onWalkComplete } = open();
  at(12 * MIN);
  fireEvent.press(getByTestId("finish-walk"));
  fireEvent.press(getByTestId("finish-walk"));
  expect(onWalkComplete).toHaveBeenCalledTimes(1);
  expect(onWalkComplete.mock.calls[0][0].durationMinutes).toBe(12);
});

test("an async finish that fails can be sent again; one that is pending cannot", async () => {
  let reject;
  const onWalkComplete = jest.fn(() => new Promise((_res, rej) => (reject = rej)));
  const { getByTestId } = open(undefined, onWalkComplete);
  at(20 * MIN);
  fireEvent.press(getByTestId("finish-walk"));
  fireEvent.press(getByTestId("finish-walk")); // still sending
  expect(onWalkComplete).toHaveBeenCalledTimes(1);
  await act(async () => {
    reject(new Error("offline"));
  });
  fireEvent.press(getByTestId("finish-walk"));
  expect(onWalkComplete).toHaveBeenCalledTimes(2);
});

test("finishing after a few seconds: asks (keep walking / cancel) instead of saving a 0-minute walk", () => {
  const { getByTestId, onWalkComplete, onClose } = open();
  at(10 * 1000);
  fireEvent.press(getByTestId("finish-walk"));
  expect(onWalkComplete).not.toHaveBeenCalled();
  const [title, body, buttons] = Alert.alert.mock.calls[0];
  expect(title).toBe("El paseo recién empieza");
  expect(body).toMatch(/corto/);
  expect(buttons.map((b) => b.text)).toEqual(["Seguir caminando", "Cancelar paseo"]);
  buttons[1].onPress();
  expect(onClose).toHaveBeenCalled();
});

test("back from the lock screen: the countdown shows the real time at once", () => {
  const { getByText } = open({ durationMinutes: 30 });
  act(() => {
    jest.setSystemTime(START + 10 * MIN); // no ticks while locked
    appStateListener("active");
  });
  expect(getByText("20:00")).toBeTruthy();
});

test("a very long walk in the background: time-up shows, and the whole walk is recorded", () => {
  const { getByText, getByTestId, onWalkComplete } = open({ durationMinutes: 30 });
  act(() => {
    jest.setSystemTime(START + 5 * 60 * MIN);
    appStateListener("active");
  });
  expect(getByText("Se terminó el tiempo del paseo")).toBeTruthy();
  fireEvent.press(getByTestId("finish-walk"));
  expect(onWalkComplete.mock.calls[0][0].durationMinutes).toBe(300);
});

test("extending twice keeps every minute walked, including the ones past the extended plan", () => {
  const { getByText, getByTestId, onWalkComplete } = open({ durationMinutes: 1 });
  act(() => {
    jest.advanceTimersByTime(61 * 1000);
  });
  fireEvent.press(getByText("Extender 10 min"));
  act(() => {
    jest.advanceTimersByTime(12 * MIN); // 12 minutes pass at once (phone in the pocket)
  });
  // Plan 1 + 10 is over: time-up again, with 13 minutes walked.
  expect(getByText("Se terminó el tiempo del paseo")).toBeTruthy();
  fireEvent.press(getByText("Extender 15 min"));
  act(() => {
    jest.advanceTimersByTime(5 * MIN);
  });
  fireEvent.press(getByTestId("finish-walk"));
  // 13 + 5 more (the second "+15" counts from the 13 minutes, it does not swallow the 2 past the plan).
  expect(onWalkComplete.mock.calls[0][0].durationMinutes).toBe(18);
});

test("pause, lock the phone, come back: paused time is still not counted", () => {
  const { getByText, getByTestId, onWalkComplete } = open();
  at(5 * MIN);
  fireEvent.press(getByText("Pausar"));
  act(() => {
    jest.setSystemTime(START + 45 * MIN);
    appStateListener("active");
  });
  fireEvent.press(getByText("Reanudar"));
  at(47 * MIN);
  fireEvent.press(getByTestId("finish-walk"));
  expect(onWalkComplete.mock.calls[0][0].durationMinutes).toBe(7);
});

test("closing and opening again starts a new walk from zero", () => {
  const onWalkComplete = jest.fn();
  const props = { walk: { durationMinutes: 30 }, petName: "Mango", onClose: jest.fn(), onWalkComplete };
  const { rerender, getByTestId } = render(<StartWalkModal visible {...props} />);
  at(15 * MIN);
  rerender(<StartWalkModal visible={false} {...props} />);
  act(() => {
    jest.setSystemTime(START + 60 * MIN);
  });
  rerender(<StartWalkModal visible {...props} />);
  at(60 * MIN + 3 * MIN);
  fireEvent.press(getByTestId("finish-walk"));
  expect(onWalkComplete.mock.calls[0][0].durationMinutes).toBe(3);
});
