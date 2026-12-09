// Night run 2 (area G) — events list + create:
//  R2-G-05 action row wraps at 360dp / Spanish, 44dp targets, RSVP locked while saving
//  R2-G-06 "1 asiste" / "3 asisten" (was "1 asisten")
//  R2-G-07 the host's own calendar entry goes when the host cancels
//  R2-G-08 today + an earlier hour is refused (the event vanished from "upcoming")
//  R2-G-09 Back on a filled create form asks to discard; double tap never posts twice
import React from "react";
import { Alert, StyleSheet } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";

let mockEvents;
let mockRsvp;
let mockCancel;
let mockCreate;
let mockDate = "2030-03-01";
let mockTime = "10:00";
const mockBack = jest.fn();
const mockListeners = {};
const mockNavigation = {
  addListener: jest.fn((name, fn) => {
    mockListeners[name] = fn;
    return () => delete mockListeners[name];
  }),
  dispatch: jest.fn(),
};

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: mockBack, push: jest.fn() }),
  useNavigation: () => mockNavigation,
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("@/utils/resolveLocation", () => ({
  resolveLocation: () => Promise.resolve({ status: "denied", coord: null }),
}));
jest.mock("@/components/Map/MapLocationView", () => () => null);
jest.mock("@/components/Map/LocationField", () => () => null);
jest.mock("@/components/DateField", () => {
  const { Text } = require("react-native");
  return { __esModule: true, default: ({ testID, value, onChange }) => <Text testID={testID} onPress={() => onChange(mockDate)}>{value || "-"}</Text> };
});
jest.mock("@/components/TimeField", () => {
  const { Text } = require("react-native");
  return { __esModule: true, default: ({ testID, value, onChange }) => <Text testID={testID} onPress={() => onChange(mockTime)}>{value || "-"}</Text> };
});
jest.mock("@/hooks/useEvents", () => ({
  useEvents: () => mockEvents,
  useRsvpEvent: () => mockRsvp,
  useCancelEvent: () => mockCancel,
  useCreateEvent: () => mockCreate,
}));
const mockRemoveSurfaceEvent = jest.fn();
jest.mock("@/utils/calendarIntegration", () => ({
  addEventToCalendar: jest.fn(),
  removeSurfaceEventFromCalendar: (...a) => mockRemoveSurfaceEvent(...a),
}));

import EventsScreen from "./events";
import EventCreateScreen from "./event-create";

const EVENT = {
  id: 9,
  title: "Encuentro de cachorros",
  starts_at: "2030-08-01T17:00:00Z",
  location_name: "Parque Centenario",
  lat: -34.6,
  lng: -58.4,
  attendee_count: 1,
  host_username: "rex",
  my_rsvp: "going",
  my_calendar_event_id: "evt-7",
  is_host: true,
};

let alertSpy;
beforeEach(() => {
  mockEvents = { data: [EVENT], isLoading: false };
  mockRsvp = { mutate: jest.fn(), isPending: false };
  mockCancel = { mutate: jest.fn() };
  mockCreate = { mutateAsync: jest.fn().mockResolvedValue({}), isPending: false };
  mockRemoveSurfaceEvent.mockReset().mockResolvedValue({ success: true });
  mockBack.mockReset();
  mockNavigation.dispatch.mockReset();
  mockDate = "2030-03-01";
  mockTime = "10:00";
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

describe("events list", () => {
  it("counts attendees with a Spanish plural", async () => {
    const { findByText, rerender } = render(<EventsScreen />);
    expect(await findByText(/1 asiste\b/)).toBeTruthy();
    mockEvents = { data: [{ ...EVENT, attendee_count: 3 }], isLoading: false };
    rerender(<EventsScreen />);
    expect(await findByText(/3 asisten/)).toBeTruthy();
  });

  it("the action row wraps and every action is a 44dp button", async () => {
    const { findByTestId, getByTestId } = render(<EventsScreen />);
    const rsvp = await findByTestId("event-rsvp-9");
    // nearest ancestor style value for `key`
    const up = (node, key) => {
      for (let n = node; n; n = n.parent) {
        const v = StyleSheet.flatten(n.props?.style)?.[key];
        if (v !== undefined) return v;
      }
      return undefined;
    };
    expect(up(rsvp.parent, "flexWrap")).toBe("wrap");
    for (const id of ["event-rsvp-9", "event-add-calendar-9", "event-directions-9", "event-cancel-9"]) {
      const node = getByTestId(id);
      expect(node.props.accessibilityRole).toBe("button");
      expect(up(node, "minHeight")).toBeGreaterThanOrEqual(44);
    }
  });

  it("RSVP is locked while the last change is saving", async () => {
    mockRsvp = { mutate: jest.fn(), isPending: true };
    const { findByTestId } = render(<EventsScreen />);
    fireEvent.press(await findByTestId("event-rsvp-9"));
    await act(async () => {});
    expect(mockRsvp.mutate).not.toHaveBeenCalled();
  });

  it("cancelling the host's event also removes the host's own calendar entry", async () => {
    const { findByTestId } = render(<EventsScreen />);
    fireEvent.press(await findByTestId("event-cancel-9"));
    alertSpy.mock.calls[0][2].find((b) => b.style === "destructive").onPress();
    mockCancel.mutate.mock.calls[0][1].onSuccess();
    await act(async () => {});
    expect(mockRemoveSurfaceEvent).toHaveBeenCalledWith("evt-7");
  });

  it("a calendar removal failure after a cancel never throws", async () => {
    mockRemoveSurfaceEvent.mockRejectedValue(new Error("denied"));
    const { findByTestId } = render(<EventsScreen />);
    fireEvent.press(await findByTestId("event-cancel-9"));
    alertSpy.mock.calls[0][2].find((b) => b.style === "destructive").onPress();
    mockCancel.mutate.mock.calls[0][1].onSuccess();
    await act(async () => {});
  });
});

describe("create event", () => {
  const fill = (screen) => {
    fireEvent.changeText(screen.getByTestId("event-title"), "Paseo 🐶 por la Costanera");
    fireEvent.press(screen.getByTestId("event-date"));
    fireEvent.press(screen.getByTestId("event-time"));
  };
  const pad = (n) => String(n).padStart(2, "0");

  it("refuses a start time earlier today", async () => {
    const past = new Date(Date.now() - 2 * 3600 * 1000);
    mockDate = `${past.getFullYear()}-${pad(past.getMonth() + 1)}-${pad(past.getDate())}`;
    mockTime = `${pad(past.getHours())}:${pad(past.getMinutes())}`;
    const screen = render(<EventCreateScreen />);
    fill(screen);
    await act(async () => {
      fireEvent.press(screen.getByTestId("event-submit"));
    });
    expect(mockCreate.mutateAsync).not.toHaveBeenCalled();
    expect(alertSpy.mock.calls[0][1]).toBe("Elegí una fecha y hora futuras.");
  });

  it("a double tap posts once, then leaves without the discard prompt", async () => {
    let resolve;
    mockCreate.mutateAsync = jest.fn(() => new Promise((r) => (resolve = r)));
    const screen = render(<EventCreateScreen />);
    fill(screen);
    fireEvent.press(screen.getByTestId("event-submit"));
    fireEvent.press(screen.getByTestId("event-submit"));
    await act(async () => resolve({}));
    expect(mockCreate.mutateAsync).toHaveBeenCalledTimes(1);
    expect(mockBack).toHaveBeenCalledTimes(1);
    const leave = { preventDefault: jest.fn(), data: { action: { type: "GO_BACK" } } };
    mockListeners.beforeRemove(leave);
    expect(leave.preventDefault).not.toHaveBeenCalled();
  });

  it("Back on a filled form asks to discard; Seguir editando stays", () => {
    const screen = render(<EventCreateScreen />);
    fill(screen);
    const leave = { preventDefault: jest.fn(), data: { action: { type: "GO_BACK" } } };
    mockListeners.beforeRemove(leave);
    expect(leave.preventDefault).toHaveBeenCalled();
    expect(alertSpy.mock.calls[0][0]).toBe("¿Descartar los cambios?");
    expect(mockNavigation.dispatch).not.toHaveBeenCalled();
    alertSpy.mock.calls[0][2][1].onPress();
    expect(mockNavigation.dispatch).toHaveBeenCalledWith({ type: "GO_BACK" });
  });

  it("Back on an empty form just leaves", () => {
    render(<EventCreateScreen />);
    const leave = { preventDefault: jest.fn(), data: { action: { type: "GO_BACK" } } };
    mockListeners.beforeRemove(leave);
    expect(leave.preventDefault).not.toHaveBeenCalled();
  });
});
