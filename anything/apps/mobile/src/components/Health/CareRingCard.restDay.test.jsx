// The day card's rest-day controls. EN + ES.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import { Alert } from "react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/components/Health/CareRing", () => ({ CareRing: () => null }));
jest.mock("@/components/DateField", () => () => null);
jest.mock("@/components/ui/Card", () => {
  const { View } = require("react-native");
  return { Card: ({ children }) => <View>{children}</View> };
});
jest.mock("@/utils/engagementNotifications", () => ({ maybeScheduleStreakSave: () => Promise.resolve() }));
jest.mock("@/components/Health/GeneralCheck/GeneralCheckModal", () => () => null);
jest.mock("@/components/Health/WalkActivity/WalkActivityModal", () => () => null);
jest.mock("@/hooks/useFetchHealthData", () => ({ useGeneralChecks: () => ({ data: { checks: [] } }) }));
jest.mock("@/hooks/useHealthReinforcement", () => ({
  useDeleteGeneralCheck: () => ({ mutateAsync: jest.fn() }),
}));

let mockRing;
const mockSetRest = jest.fn();
jest.mock("@/hooks/useCareRing", () => ({
  useCareRing: () => ({ data: mockRing }),
  useSetRestDay: () => ({ mutate: mockSetRest }),
  useSetPause: () => ({ mutate: jest.fn() }),
  useRepairStreak: () => ({ mutate: jest.fn() }),
  careRingKey: (id) => ["care-ring", id],
}));

let mockLocale = "en";
jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key, vars) => {
      const dict =
        mockLocale === "es" ? require("@/i18n/locales/es.json") : require("@/i18n/locales/en.json");
      const val = key.split(".").reduce((o, p) => (o == null ? o : o[p]), dict);
      if (typeof val !== "string") return key;
      return vars ? val.replace(/\{\{(\w+)\}\}/g, (_, n) => String(vars[n] ?? "")) : val;
    },
  }),
}));

import { CareRingCard } from "./CareRingCard";

const base = { walk_done: false, moment_done: false, care_done: false, ring_closed: false, rest_day: false, paused: false };
let alertSpy;
beforeEach(() => {
  mockLocale = "en";
  mockRing = { ...base };
  mockSetRest.mockClear();
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

// TestFlight 1.0.7: the card no longer offers "Taking a rest day?" — "Pause for a while" covers it. A rest day that is
// already on can still be ended, with no confirmation.
test("no rest-day link is offered (EN + ES)", () => {
  for (const locale of ["en", "es"]) {
    mockLocale = locale;
    const screen = render(<CareRingCard petId={7} petName="Mango" />);
    expect(screen.queryByText("Taking a rest day?")).toBeNull();
    expect(screen.queryByText("¿Te tomás un día de descanso?")).toBeNull();
    expect(screen.getByText(locale === "es" ? "Pausar por un tiempo" : "Pause for a while")).toBeTruthy();
    screen.unmount();
  }
  expect(mockSetRest).not.toHaveBeenCalled();
});

test("turning it off needs no confirmation", () => {
  mockRing = { ...base, rest_day: true };
  const screen = render(<CareRingCard petId={7} petName="Mango" />);
  fireEvent.press(screen.getByText("It's not a rest day"));
  expect(alertSpy).not.toHaveBeenCalled();
  expect(mockSetRest).toHaveBeenCalledWith(false);
});

test("Spanish: ending a rest day", () => {
  mockLocale = "es";
  mockRing = { ...base, rest_day: true };
  const screen = render(<CareRingCard petId={7} petName="Mango" />);
  fireEvent.press(screen.getByText("No es un día de descanso"));
  expect(mockSetRest).toHaveBeenCalledWith(false);
});
