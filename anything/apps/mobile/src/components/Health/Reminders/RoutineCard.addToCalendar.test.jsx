// Android pass E: "Add to calendar" on a walk routine card looped addWalkToCalendar per walk — one
// permission prompt and one "Added to calendar" dialog PER walk — and a second tap while it ran added
// every walk twice. The card now hands all walks to addWalksToCalendar once and ignores repeat taps.
import React from "react";
import { render, fireEvent, act, screen } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
let mockResolveAdd;
const mockAddWalks = jest.fn(
  () =>
    new Promise((resolve) => {
      mockResolveAdd = resolve;
    }),
);
jest.mock("@/utils/calendarIntegration", () => ({
  addWalkToCalendar: jest.fn(),
  addWalksToCalendar: (...args) => mockAddWalks(...args),
}));

import RoutineCard from "./RoutineCard";

const walk = (time) => ({ time, durationMinutes: 30, frequency: "daily" });
const routine = {
  id: "r1",
  type: "walk",
  petId: 1,
  petName: "Mango",
  isActive: true,
  title: "Walks",
  walks: [walk("08:00"), walk("13:00"), walk("19:30")],
};

describe.each(["en", "es"])("RoutineCard Add to calendar (%s)", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
    mockAddWalks.mockClear();
  });
  afterAll(() => {
    delete global.__lang;
  });

  test("adds all walks in one call, and a second tap while busy does nothing", async () => {
    render(<RoutineCard routine={routine} onEdit={jest.fn()} onToggle={jest.fn()} onDelete={jest.fn()} />);
    const button = screen.getByTestId("routine-add-to-calendar");
    fireEvent.press(button);
    fireEvent.press(button);
    expect(mockAddWalks).toHaveBeenCalledTimes(1);
    expect(mockAddWalks.mock.calls[0][0]).toHaveLength(3);
    expect(mockAddWalks.mock.calls[0][1]).toBe("Mango");
    await act(async () => {
      mockResolveAdd(3);
    });
    // Free again once the first run finished.
    fireEvent.press(screen.getByTestId("routine-add-to-calendar"));
    expect(mockAddWalks).toHaveBeenCalledTimes(2);
    await act(async () => {
      mockResolveAdd(3);
    });
  });

  test("a failed run (rejected) frees the button again", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    mockAddWalks.mockImplementationOnce(() => Promise.reject(new Error("x")));
    render(<RoutineCard routine={routine} onEdit={jest.fn()} onToggle={jest.fn()} onDelete={jest.fn()} />);
    await act(async () => {
      fireEvent.press(screen.getByTestId("routine-add-to-calendar"));
    });
    expect(screen.getByTestId("routine-add-to-calendar").props.accessibilityState?.disabled).toBe(false);
  });
});
