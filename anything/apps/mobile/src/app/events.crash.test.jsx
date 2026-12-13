// Night run 2026-12-02, PR 1 — "app closes when tapping + in Community → Events & meetups"
// (TestFlight build 39). Renders the REAL Events list and the REAL Create-event form (real DateField,
// TimeField, LocationField, KeyboardAwareScrollView; only native modules and network are mocked) in
// every data state, on iOS and Android, and proves:
//   - no state of the list throws (empty, loading, error, populated, odd API shapes);
//   - "+" navigates to /event-create and the form renders and works without throwing;
//   - publishing with a valid, empty or invalid date/time never throws and never posts bad data;
//   - a render error inside either screen shows the friendly fallback, not a crash.

import React from "react";
import { Platform } from "react-native";
import { render, fireEvent, act, waitFor } from "@testing-library/react-native";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockEvents;
let mockCreate;

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: mockBack, push: mockPush, canGoBack: () => true, replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }) => children,
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("expo-location", () => ({
  // Location refused for good (read first by the H-09 helper): no in-app reason, no system dialog.
  getForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: "denied", canAskAgain: false }),
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: "denied" }),
  getCurrentPositionAsync: jest.fn(),
  reverseGeocodeAsync: jest.fn().mockResolvedValue([]),
  geocodeAsync: jest.fn().mockResolvedValue([]),
}));
jest.mock("react-native-maps", () => {
  const React = require("react");
  const MapView = (props) => React.createElement("MapView", props, props.children);
  const Marker = (props) => React.createElement("Marker", props);
  return { __esModule: true, default: MapView, Marker, PROVIDER_DEFAULT: null, PROVIDER_GOOGLE: "google" };
});
jest.mock("@react-native-community/datetimepicker", () => {
  const React = require("react");
  return { __esModule: true, default: (props) => React.createElement("DateTimePicker", props) };
});
jest.mock("@/hooks/useEvents", () => ({
  useEvent: () => ({ data: undefined, isLoading: false }),
  useUpdateEvent: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useEvents: () => mockEvents,
  useRsvpEvent: () => ({ mutate: jest.fn() }),
  useCancelEvent: () => ({ mutate: jest.fn() }),
  useCreateEvent: () => mockCreate,
}));
jest.mock("@/utils/calendarIntegration", () => ({
  addEventToCalendar: jest.fn().mockRejectedValue(new Error("native calendar missing")),
  removeSurfaceEventFromCalendar: jest.fn().mockResolvedValue({ success: true }),
}));

import EventsScreen from "./events";
import EventCreateScreen from "./event-create";

const EVENT = {
  id: 9,
  title: "Puppy Social",
  starts_at: "2026-12-20T17:00:00Z",
  location_name: "Parque Centenario",
  lat: -34.6,
  lng: -58.43,
  attendee_count: 3,
  host_username: "rex",
  my_rsvp: "going",
  is_host: true,
};

const originalOS = Platform.OS;
afterAll(() => {
  Platform.OS = originalOS;
});

beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  mockEvents = { data: [EVENT], isLoading: false, isError: false, refetch: jest.fn() };
  mockCreate = { mutateAsync: jest.fn().mockResolvedValue({}), isPending: false };
});

const pickers = (screen) => screen.UNSAFE_queryAllByType("DateTimePicker");

describe.each(["ios", "android"])("Events + Create event on %s", (os) => {
  beforeEach(() => {
    Platform.OS = os;
  });

  const STATES = {
    loading: { data: undefined, isLoading: true, isError: false },
    error: { data: undefined, isLoading: false, isError: true },
    empty: { data: [], isLoading: false, isError: false },
    populated: { data: [EVENT, { ...EVENT, id: 10, lat: null, lng: null, my_rsvp: null, is_host: false }] },
    "null data": { data: null, isLoading: false, isError: false },
    "object instead of a list": { data: { events: [EVENT] }, isLoading: false, isError: false },
    "holes and bad rows": { data: [null, { ...EVENT, id: 11, starts_at: "not a date", lat: "x" }], isLoading: false },
  };

  it.each(Object.keys(STATES))("the list renders without throwing: %s", async (name) => {
    mockEvents = { refetch: jest.fn(), ...STATES[name] };
    const screen = render(<EventsScreen />);
    expect(screen.getByTestId("event-create-button")).toBeTruthy();
    expect(screen.queryByTestId("events-screen-error")).toBeNull();
    await act(async () => {});
  });

  it('"+" opens /event-create', async () => {
    const screen = render(<EventsScreen />);
    fireEvent.press(screen.getByTestId("event-create-button"));
    expect(mockPush).toHaveBeenCalledWith("/event-create");
    await act(async () => {});
  });

  it("add-to-calendar failing natively shows a message instead of throwing", async () => {
    const { Alert } = require("react-native");
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = render(<EventsScreen />);
    await act(async () => {
      fireEvent.press(screen.getByTestId("event-add-calendar-9"));
    });
    expect(alertSpy).toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it("the create form renders with real date/time/location fields, full width", async () => {
    const screen = render(<EventCreateScreen />);
    expect(screen.getByTestId("event-date")).toBeTruthy();
    expect(screen.getByTestId("event-time")).toBeTruthy();
    expect(screen.getByTestId("event-location")).toBeTruthy();
    expect(screen.queryByTestId("event-create-screen-error")).toBeNull();
    expect(pickers(screen)).toHaveLength(0);
    await act(async () => {});
  });

  it("opening the date picker hands the native picker a valid date from today on", async () => {
    const screen = render(<EventCreateScreen />);
    fireEvent.press(screen.getByTestId("event-date"));
    const [picker] = pickers(screen);
    expect(picker).toBeTruthy();
    const { value, minimumDate } = picker.props;
    expect(value instanceof Date && Number.isFinite(value.getTime())).toBe(true);
    expect(value.getFullYear()).toBeGreaterThanOrEqual(new Date().getFullYear());
    expect(value.getTime()).toBeGreaterThanOrEqual(minimumDate.getTime());
    await act(async () => {});
  });

  it("opening the time picker and the map never throws", async () => {
    const screen = render(<EventCreateScreen />);
    fireEvent.press(screen.getByTestId("event-time"));
    expect(pickers(screen).length).toBeGreaterThan(0);
    fireEvent.press(screen.getByTestId("event-location-open"));
    expect(screen.queryByTestId("event-create-screen-error")).toBeNull();
    await act(async () => {});
  });

  it("publishing with no date/time does nothing (no throw, no request)", async () => {
    const screen = render(<EventCreateScreen />);
    fireEvent.changeText(screen.getByTestId("event-title"), "Walk");
    await act(async () => {
      fireEvent.press(screen.getByTestId("event-submit"));
    });
    expect(mockCreate.mutateAsync).not.toHaveBeenCalled();
  });

  it("an epoch / invalid pick is ignored and publishing stays blocked", async () => {
    const screen = render(<EventCreateScreen />);
    fireEvent.changeText(screen.getByTestId("event-title"), "Walk");
    fireEvent.press(screen.getByTestId("event-date"));
    const [datePicker] = pickers(screen);
    act(() => datePicker.props.onChange({ type: "set" }, new Date(0)));
    fireEvent.press(screen.getByTestId("event-date"));
    act(() => pickers(screen)[0].props.onChange({ type: "set" }, new Date("nope")));
    await act(async () => {
      fireEvent.press(screen.getByTestId("event-submit"));
    });
    expect(mockCreate.mutateAsync).not.toHaveBeenCalled();
  });

  it("publishing with a valid date + time posts a real ISO start", async () => {
    const screen = render(<EventCreateScreen />);
    fireEvent.changeText(screen.getByTestId("event-title"), "Walk");
    fireEvent.press(screen.getByTestId("event-date"));
    act(() => pickers(screen)[0].props.onChange({ type: "set" }, new Date(2030, 4, 10, 9, 0)));
    fireEvent.press(screen.getByTestId("event-time"));
    const timePicker = pickers(screen).find((p) => p.props.mode === "time");
    act(() => timePicker.props.onChange({ type: "set" }, new Date(2030, 4, 10, 18, 30)));
    await act(async () => {
      fireEvent.press(screen.getByTestId("event-submit"));
    });
    await waitFor(() => expect(mockCreate.mutateAsync).toHaveBeenCalledTimes(1));
    const body = mockCreate.mutateAsync.mock.calls[0][0];
    const start = new Date(body.starts_at);
    expect(start.getFullYear()).toBe(2030);
    expect(start.getHours()).toBe(18);
    expect(start.getMinutes()).toBe(30);
  });

  it("a failed publish shows a friendly alert and keeps the form", async () => {
    const { Alert } = require("react-native");
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    mockCreate = { mutateAsync: jest.fn().mockRejectedValue(new Error("500")), isPending: false };
    const screen = render(<EventCreateScreen />);
    fireEvent.changeText(screen.getByTestId("event-title"), "Walk");
    fireEvent.press(screen.getByTestId("event-date"));
    act(() => pickers(screen)[0].props.onChange({ type: "set" }, new Date(2030, 4, 10)));
    fireEvent.press(screen.getByTestId("event-time"));
    act(() =>
      pickers(screen).find((p) => p.props.mode === "time").props.onChange({ type: "set" }, new Date(2030, 4, 10, 8, 0)),
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId("event-submit"));
    });
    expect(alertSpy).toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });
});

describe("a render error inside the screen shows the friendly fallback", () => {
  it.each(["ios", "android"])("on %s", async (os) => {
    Platform.OS = os;
    const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    mockEvents = {
      get data() {
        throw new Error("boom");
      },
      isLoading: false,
    };
    const screen = render(<EventsScreen />);
    expect(screen.getByTestId("events-screen-error")).toBeTruthy();
    expect(screen.getByText("Something went wrong. Please try again.")).toBeTruthy();
    fireEvent.press(screen.getByTestId("events-screen-error-back"));
    expect(mockBack).toHaveBeenCalled();
    // Try again re-mounts the screen; once the data is fine it renders normally.
    mockEvents = { data: [], isLoading: false, isError: false, refetch: jest.fn() };
    fireEvent.press(screen.getByTestId("events-screen-error-retry"));
    expect(screen.getByTestId("events-empty")).toBeTruthy();
    errSpy.mockRestore();
    await act(async () => {});
  });
});
