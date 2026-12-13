// Events list + create (ticket 2.74):
//   - list + map render from real events; RSVP toggles; host-only cancel affordance;
//   - empty state when none;
//   - create-event posts the right body incl. the map location.
// Map (2.68), DateField/TimeField/LocationField, expo-location, and hooks are mocked.

import React from "react";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";

let mockEvents;
let mockRsvp;
let mockCancel;
let mockCreate;

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: mockPush }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
const mockServices = jest.fn();
const mockReqPerm = jest.fn();
const mockGetPerm = jest.fn();
const mockPos = jest.fn();
jest.mock("expo-location", () => ({
  hasServicesEnabledAsync: (...a) => mockServices(...a),
  requestForegroundPermissionsAsync: (...a) => mockReqPerm(...a),
  getForegroundPermissionsAsync: (...a) => mockGetPerm(...a),
  getCurrentPositionAsync: (...a) => mockPos(...a),
}));
jest.mock("@/components/Map/MapLocationView", () => {
  const { Text } = require("react-native");
  return ({ points }) => <Text testID="map-view">{`m:${points?.length || 0}`}</Text>;
});
jest.mock("@/hooks/useEvents", () => ({
  useEvent: () => ({ data: undefined, isLoading: false }),
  useUpdateEvent: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useEvents: () => mockEvents,
  useRsvpEvent: () => mockRsvp,
  useCancelEvent: () => mockCancel,
  useCreateEvent: () => mockCreate,
}));

const mockAddEventToCalendar = jest.fn();
const mockRemoveSurfaceEvent = jest.fn();
jest.mock("@/utils/calendarIntegration", () => ({
  addEventToCalendar: (...a) => mockAddEventToCalendar(...a),
  removeSurfaceEventFromCalendar: (...a) => mockRemoveSurfaceEvent(...a),
}));

import { AppState, Linking, Platform } from "react-native";
import EventsScreen from "./events";

const EVENT = {
  id: 9,
  title: "Puppy Social",
  starts_at: "2026-08-01T17:00:00Z",
  location_name: "Central Park",
  lat: 40.7,
  lng: -74,
  attendee_count: 3,
  host_username: "rex",
  my_rsvp: null,
  is_host: false,
};

import { answerLocationRationale } from "@/testing/locationRationale";

beforeEach(() => {
  mockEvents = { data: [EVENT], isLoading: false };
  mockRsvp = { mutate: jest.fn() };
  mockCancel = { mutate: jest.fn() };
  mockCreate = { mutateAsync: jest.fn().mockResolvedValue({}), isPending: false };
  mockAddEventToCalendar.mockResolvedValue({ success: true, eventId: "evt-1" });
  mockRemoveSurfaceEvent.mockResolvedValue({ success: true });
  // Default: services on, permission denied (no position).
  mockServices.mockReset().mockResolvedValue(true);
  mockReqPerm.mockReset().mockResolvedValue({ status: "denied" });
  mockGetPerm.mockReset().mockResolvedValue({ status: "denied" });
  mockPos.mockReset();
  // H-09: not allowed yet (still askable) → the in-app reason shows before the system dialog; Continue.
  answerLocationRationale("continue");
});

const grantLocation = (coords = { latitude: -34.6037, longitude: -58.3816 }) => {
  mockReqPerm.mockResolvedValue({ status: "granted" });
  mockGetPerm.mockResolvedValue({ status: "granted" });
  mockPos.mockResolvedValue({ coords });
};

it("renders the map + an event row and RSVPs", async () => {
  grantLocation();
  const { findByTestId, getByTestId } = render(<EventsScreen />);
  expect(await findByTestId("event-9")).toBeTruthy();
  expect((await findByTestId("map-view")).props.children).toBe("m:1");
  fireEvent.press(getByTestId("event-rsvp-9"));
  expect(mockRsvp.mutate).toHaveBeenCalledWith(
    expect.objectContaining({ eventId: 9, status: "going" }),
    expect.anything(),
  );
});

// iOS build 50: a juntada card could not be opened, and "Cancelar" sat next to "Asistir" on the card
// (one tap from deleting it). The card opens the event page; cancelling lives there, behind a confirm.
it("a card opens the event page and has no cancel button, even for the host", async () => {
  mockEvents = { data: [{ ...EVENT, is_host: true }], isLoading: false };
  const { findByTestId, queryByTestId } = render(<EventsScreen />);
  fireEvent.press(await findByTestId("event-open-9"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/event-detail", params: { id: "9" } });
  expect(queryByTestId("event-cancel-9")).toBeNull();
});

it("shows an empty state when there are no events", async () => {
  mockEvents = { data: [], isLoading: false };
  const { findByTestId } = render(<EventsScreen />);
  expect(await findByTestId("events-empty")).toBeTruthy();
});

// React Query keeps `data` and flips isError when a refetch fails (pull-down, the refetch after an RSVP, or a
// reconnect on a flaky network): the events already on screen must stay; the error shows only with nothing cached.
it("a failed refresh keeps the cached events; the error shows only with nothing cached", async () => {
  mockEvents = { data: [EVENT], isLoading: false, isError: true, refetch: jest.fn() };
  const utils = render(<EventsScreen />);
  expect(await utils.findByTestId("event-9")).toBeTruthy();
  expect(utils.queryByTestId("events-error")).toBeNull();

  mockEvents = { data: undefined, isLoading: false, isError: true, refetch: jest.fn() };
  utils.rerender(<EventsScreen />);
  expect(await utils.findByTestId("events-error")).toBeTruthy();
});

// ── 2.80 / iOS build 50: add-to-calendar shows to everyone; adding it also marks you as going ──
it("shows add-to-calendar before RSVPing; adding it RSVPs going with the calendar id", async () => {
  const { findByTestId } = render(<EventsScreen />);
  fireEvent.press(await findByTestId("event-add-calendar-9")); // my_rsvp: null
  await waitFor(() =>
    expect(mockRsvp.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: 9, status: "going", calendar_event_id: "evt-1" }),
      expect.anything(),
    ),
  );
});

it("shows Directions for an event with only an address, and none with no place at all", async () => {
  mockEvents = {
    data: [
      { ...EVENT, lat: null, lng: null, location_name: "B1791, Pilar" },
      { ...EVENT, id: 10, lat: null, lng: null, location_name: null },
    ],
    isLoading: false,
  };
  const { findByTestId, queryByTestId } = render(<EventsScreen />);
  expect(await findByTestId("event-directions-9")).toBeTruthy();
  expect(queryByTestId("event-directions-10")).toBeNull();
});

it("shows add-to-calendar when going, and persists the device event id", async () => {
  mockEvents = { data: [{ ...EVENT, my_rsvp: "going" }], isLoading: false };
  const { findByTestId, getByTestId } = render(<EventsScreen />);
  await findByTestId("event-add-calendar-9");
  fireEvent.press(getByTestId("event-add-calendar-9"));
  await waitFor(() => expect(mockAddEventToCalendar).toHaveBeenCalled());
  await waitFor(() =>
    expect(mockRsvp.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: 9, status: "going", calendar_event_id: "evt-1" }),
      // R2-G-20: a failed save of the calendar id is reported (onError).
      expect.objectContaining({ onError: expect.any(Function) }),
    ),
  );
});

it("un-RSVP removes the device calendar event and clears the stored id", async () => {
  mockEvents = {
    data: [{ ...EVENT, my_rsvp: "going", my_calendar_event_id: "evt-1" }],
    isLoading: false,
  };
  const { getByTestId } = render(<EventsScreen />);
  fireEvent.press(getByTestId("event-rsvp-9")); // going → not_going
  await waitFor(() => expect(mockRemoveSurfaceEvent).toHaveBeenCalledWith("evt-1"));
  await waitFor(() =>
    expect(mockRsvp.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: 9, status: "not_going", calendar_event_id: null }),
      expect.anything(),
    ),
  );
});

// night-run 2026-12-02 follow-up: without a real location the screen shows NO map (it could start on
// New York before), a friendly "turn on location" card with Open Settings, and the list stays browsable.
describe.each(["ios", "android"])("Events without a location (%s)", (os) => {
  const realOS = Platform.OS;
  beforeEach(() => {
    Platform.OS = os;
    jest.spyOn(Linking, "openSettings").mockResolvedValue(true);
  });
  afterEach(() => {
    Platform.OS = realOS;
    jest.restoreAllMocks();
  });

  const expectNoLocationState = async (utils) => {
    expect(await utils.findByTestId("events-location-off")).toBeTruthy();
    expect(utils.getByText("Turn on location to see events near you")).toBeTruthy();
    expect(utils.getByText("You can still browse all upcoming events below.")).toBeTruthy();
    expect(utils.queryByTestId("map-view")).toBeNull();
    // The list is still there to browse.
    expect(utils.getByTestId("event-9")).toBeTruthy();
  };

  it("permission denied → no map, friendly card, list still browsable; Open Settings opens the OS settings", async () => {
    const utils = render(<EventsScreen />);
    await expectNoLocationState(utils);
    fireEvent.press(utils.getByTestId("events-open-settings"));
    expect(Linking.openSettings).toHaveBeenCalled();
  });

  it("location services off → same friendly state (no permission dialog)", async () => {
    mockServices.mockResolvedValue(false);
    const utils = render(<EventsScreen />);
    await expectNoLocationState(utils);
    expect(mockReqPerm).not.toHaveBeenCalled();
  });

  it.each([
    ["null", { latitude: null, longitude: null }],
    ["NaN", { latitude: NaN, longitude: NaN }],
    ["missing", {}],
  ])("granted but %s coordinates → no map, friendly state", async (_l, coords) => {
    grantLocation(coords);
    const utils = render(<EventsScreen />);
    await waitFor(() => expect(mockPos).toHaveBeenCalled());
    await expectNoLocationState(utils);
  });

  it("a location error (e.g. services turned off mid-request) → friendly state, never a crash", async () => {
    mockReqPerm.mockResolvedValue({ status: "granted" });
    mockPos.mockRejectedValue(new Error("Location services are disabled"));
    const utils = render(<EventsScreen />);
    await expectNoLocationState(utils);
  });

  it("valid coordinates → the map shows the nearby events and no location card", async () => {
    grantLocation();
    const utils = render(<EventsScreen />);
    expect((await utils.findByTestId("map-view")).props.children).toBe("m:1");
    expect(utils.queryByTestId("events-location-off")).toBeNull();
  });

  it("no location + no events → the card and the empty state, still no map", async () => {
    mockEvents = { data: [], isLoading: false };
    const utils = render(<EventsScreen />);
    expect(await utils.findByTestId("events-location-off")).toBeTruthy();
    expect(utils.getByTestId("events-empty")).toBeTruthy();
    expect(utils.queryByTestId("map-view")).toBeNull();
  });

  it("coming back from Settings with location on shows the map — the re-check never prompts", async () => {
    let onAppState;
    jest.spyOn(AppState, "addEventListener").mockImplementation((_type, fn) => {
      onAppState = fn;
      return { remove: jest.fn() };
    });
    const utils = render(<EventsScreen />);
    await utils.findByTestId("events-location-off");
    expect(mockReqPerm).toHaveBeenCalledTimes(1);
    // The user allowed location in Settings and returns to the app.
    mockGetPerm.mockResolvedValue({ status: "granted" });
    mockPos.mockResolvedValue({ coords: { latitude: -34.6, longitude: -58.4 } });
    await act(async () => {
      onAppState("active");
    });
    expect(await utils.findByTestId("map-view")).toBeTruthy();
    expect(utils.queryByTestId("events-location-off")).toBeNull();
    expect(mockReqPerm).toHaveBeenCalledTimes(1);
  });
});

// Android pass F (2026-12): useCancelEvent has no error handler, so a failed cancel did nothing.
// H-09 — the first open explains why before the system location dialog; "Not now" asks nothing.
it("first open: the in-app reason comes before the system dialog", async () => {
  const { Alert } = require("react-native");
  const utils = render(<EventsScreen />);
  await utils.findByTestId("events-location-off");
  const whyCall = Alert.alert.mock.calls.findIndex((c) => c[0] === "Use your location?");
  expect(whyCall).toBeGreaterThanOrEqual(0);
  expect(Alert.alert.mock.invocationCallOrder[whyCall]).toBeLessThan(mockReqPerm.mock.invocationCallOrder[0]);
});

it("'Not now' on the reason: no system dialog, the list still browsable", async () => {
  answerLocationRationale("notNow");
  const utils = render(<EventsScreen />);
  expect(await utils.findByTestId("events-location-off")).toBeTruthy();
  expect(utils.getByTestId("event-9")).toBeTruthy();
  expect(mockReqPerm).not.toHaveBeenCalled();
});
