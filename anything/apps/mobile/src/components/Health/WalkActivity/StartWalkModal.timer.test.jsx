// The walk timer reads the clock. JS timers stop while the phone is locked or the app is in the background, so counting
// ticks recorded a 20-minute walk with the phone in a pocket as ~0 minutes; "+N min" also took minutes off the walk.

import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";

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

beforeEach(() => {
  jest.useFakeTimers({ now: START });
});
afterEach(() => {
  jest.useRealTimers();
});

const open = (walk) => {
  const onWalkComplete = jest.fn();
  const screen = render(
    <StartWalkModal visible walk={walk} petName="Mango" onClose={jest.fn()} onWalkComplete={onWalkComplete} />,
  );
  return { ...screen, onWalkComplete };
};

test("time spent with the app in the background counts: 20 minutes walked with no ticks records 20 minutes", () => {
  const { getByText, onWalkComplete } = open({ durationMinutes: 30, name: "Paseo de la mañana", pace: "relaxed" });
  // Phone locked: the clock moves on, the interval does not fire.
  act(() => {
    jest.setSystemTime(START + 20 * MIN);
    jest.advanceTimersByTime(1000);
  });
  expect(getByText("Relajado")).toBeTruthy(); // the pace is translated, not the raw "relaxed"
  fireEvent.press(getByText("Terminar paseo"));
  expect(onWalkComplete).toHaveBeenCalledWith(expect.objectContaining({ durationMinutes: 20 }));
});

test("paused time is not counted", () => {
  const { getByText, onWalkComplete } = open({ durationMinutes: 30 });
  act(() => {
    jest.setSystemTime(START + 5 * MIN);
    jest.advanceTimersByTime(1000);
  });
  fireEvent.press(getByText("Pausar"));
  act(() => {
    jest.setSystemTime(START + 15 * MIN); // 10 minutes paused
    jest.advanceTimersByTime(1000);
  });
  fireEvent.press(getByText("Reanudar"));
  act(() => {
    jest.setSystemTime(START + 18 * MIN);
    jest.advanceTimersByTime(1000);
  });
  fireEvent.press(getByText("Terminar paseo"));
  const { durationMinutes } = onWalkComplete.mock.calls[0][0];
  expect(durationMinutes).toBe(8);
});

test("extending a finished plan keeps the minutes already walked", () => {
  const { getByText, onWalkComplete } = open({ durationMinutes: 1 });
  act(() => {
    jest.advanceTimersByTime(61 * 1000);
  });
  expect(getByText("Se terminó el tiempo del paseo")).toBeTruthy();
  fireEvent.press(getByText("Extender 10 min"));
  act(() => {
    jest.advanceTimersByTime(3 * MIN);
  });
  fireEvent.press(getByText("Terminar paseo"));
  // 1 minute + 3 more = 4 (it used to be 1 + 3 - 10 = -6).
  expect(onWalkComplete.mock.calls[0][0].durationMinutes).toBe(4);
});

test("no planned walk (started from Track): it still opens and times with a fallback name", () => {
  const { getByText, onWalkComplete } = open(undefined);
  expect(getByText(/Paseo/)).toBeTruthy();
  act(() => {
    jest.setSystemTime(START + 12 * MIN);
    jest.advanceTimersByTime(1000);
  });
  fireEvent.press(getByText("Terminar paseo"));
  expect(onWalkComplete.mock.calls[0][0].durationMinutes).toBe(12);
});
