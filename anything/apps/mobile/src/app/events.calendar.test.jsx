// Night 7 — events "Add to calendar":
//  R2-F-14 calendar refused for good → "Open settings" instead of a dead end
//  R2-G-21 the permission / failure copy speaks of the RSVP, not "your booking"
//  R2-G-20 storing the calendar id fails → say a second tap may add a copy (was silent)
import React from "react";
import { Alert } from "react-native";
import { render, fireEvent, waitFor } from "@testing-library/react-native";

let mockEvents;
let mockRsvp;
const mockAddEvent = jest.fn();
const mockAlertNeeded = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useNavigation: () => ({ addListener: jest.fn(() => () => {}), dispatch: jest.fn() }),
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
jest.mock("@/hooks/useEvents", () => ({
  useEvent: () => ({ data: undefined, isLoading: false }),
  useUpdateEvent: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useEvents: () => mockEvents,
  useRsvpEvent: () => mockRsvp,
  useCancelEvent: () => ({ mutate: jest.fn() }),
}));
jest.mock("@/utils/calendarIntegration", () => ({
  addEventToCalendar: (...a) => mockAddEvent(...a),
  alertCalendarPermissionNeeded: (...a) => mockAlertNeeded(...a),
  removeSurfaceEventFromCalendar: jest.fn(),
}));

import EventsScreen from "./events";

const es = require("@/i18n/locales/es.json");
const EVENT = {
  id: 9,
  title: "Encuentro de cachorros",
  starts_at: "2030-08-01T17:00:00Z",
  location_name: "Parque Centenario",
  attendee_count: 1,
  host_username: "rex",
  my_rsvp: "going",
  my_calendar_event_id: null,
  is_host: false,
};

let alertSpy;
beforeEach(() => {
  mockEvents = { data: [EVENT], isLoading: false };
  mockRsvp = { mutate: jest.fn(), isPending: false };
  mockAddEvent.mockReset();
  mockAlertNeeded.mockReset();
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

async function tapAdd() {
  const utils = render(<EventsScreen />);
  fireEvent.press(await utils.findByTestId("event-add-calendar-9"));
  return utils;
}

it("blocked permission offers the phone's settings", async () => {
  mockAddEvent.mockResolvedValue({ success: false, error: "permission_denied", blocked: true });
  await tapAdd();
  await waitFor(() => expect(mockAlertNeeded).toHaveBeenCalledWith("blocked"));
  expect(alertSpy).not.toHaveBeenCalled();
});

it("a plain refusal and a failure use RSVP copy, not 'booking'", async () => {
  mockAddEvent.mockResolvedValue({ success: false, error: "permission_denied" });
  await tapAdd();
  await waitFor(() => expect(alertSpy).toHaveBeenCalled());
  expect(alertSpy.mock.calls[0][1]).toBe(es.calendar.permissionBodyEvent);
  expect(alertSpy.mock.calls[0][1]).not.toMatch(/reserva/);

  alertSpy.mockClear();
  mockAddEvent.mockResolvedValue({ success: false, error: "calendar_unavailable" });
  await tapAdd();
  await waitFor(() => expect(alertSpy).toHaveBeenCalled());
  expect(alertSpy.mock.calls[0][1]).toBe(es.calendar.couldNotAddEvent);
});

it("if saving the calendar link fails the person is told a second tap may duplicate it", async () => {
  mockAddEvent.mockResolvedValue({ success: true, eventId: "evt-1" });
  await tapAdd();
  await waitFor(() => expect(mockRsvp.mutate).toHaveBeenCalled());
  const [vars, opts] = mockRsvp.mutate.mock.calls[0];
  expect(vars).toEqual({ eventId: 9, status: "going", calendar_event_id: "evt-1" });
  alertSpy.mockClear();
  opts.onError(new Error("Network request failed"));
  expect(alertSpy.mock.calls[0][1]).toBe(es.calendar.linkNotSaved);
});
