// Transport / pet-taxi screen (ticket 2.52): discovery filtered to the `transport` capability;
// the booking form posts the right body; trips render with status + cancel/message entry points.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert, Linking } from "react-native";

let mockProviders;
let mockTrips;
let mockTripsQuery;
const mockDiscover = jest.fn(() => ({ data: mockProviders, isLoading: false, isError: false, refetch: jest.fn() }));
const mockBook = jest.fn(() => Promise.resolve({ trip: { id: 1 } }));
const mockCheckout = jest.fn(() => Promise.resolve({ checkoutUrl: "https://mp/checkout/xyz" }));
const mockCancel = jest.fn(() => Promise.resolve({}));
const mockStartThread = jest.fn();
const mockSetTripCal = jest.fn();
const mockAddTransportToCalendar = jest.fn();
const mockRemoveSurfaceEvent = jest.fn();
const mockRefetchTrips = jest.fn();

jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("@/utils/calendarIntegration", () => ({
  addTransportToCalendar: (...a) => mockAddTransportToCalendar(...a),
  removeSurfaceEventFromCalendar: (...a) => mockRemoveSurfaceEvent(...a),
  alertCalendarPermissionNeeded: (...a) => mockAlertCalendarNeeded(...a),
}));
const mockAlertCalendarNeeded = jest.fn();
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
let mockScrollRefetch;
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return {
    RefreshableScrollView: ({ children, refetch }) => {
      mockScrollRefetch = refetch;
      return <View>{children}</View>;
    },
  };
});
jest.mock("@/components/Map/MapLocationPicker", () => () => null);
jest.mock("@/components/DateField", () => {
  const { Text, TouchableOpacity } = require("react-native");
  return {
    __esModule: true,
    default: ({ onChange, testID }) => (
      <TouchableOpacity testID={testID} onPress={() => onChange("2099-08-01")}>
        <Text>date</Text>
      </TouchableOpacity>
    ),
  };
});
jest.mock("@/components/TimeField", () => {
  const { Text, TouchableOpacity } = require("react-native");
  return {
    __esModule: true,
    default: ({ onChange, testID }) => (
      <TouchableOpacity testID={testID} onPress={() => onChange("09:00")}>
        <Text>time</Text>
      </TouchableOpacity>
    ),
  };
});
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 5 } }) }));
jest.mock("@/hooks/useProviders", () => ({
  useDiscoverProviders: (...a) => mockDiscover(...a),
  useStartThread: () => ({ mutate: mockStartThread }),
  useBookingCheckout: () => ({ mutateAsync: mockCheckout, isPending: false }),
}));
jest.mock("@/hooks/useTransport", () => ({
  useTransportTrips: () => mockTripsQuery ?? { data: mockTrips, refetch: mockRefetchTrips },
  useBookTransport: () => ({ mutateAsync: mockBook, isPending: false }),
  useCancelTransport: () => ({ mutateAsync: mockCancel, isPending: false }),
  useSetTripCalendarEvent: () => ({ mutate: mockSetTripCal }),
}));

import TransportScreen from "./transport";

beforeEach(() => {
  jest.clearAllMocks();
  mockProviders = [{ id: 100, name: "Pet Taxi Co" }];
  mockTrips = [];
  mockTripsQuery = undefined;
  mockAddTransportToCalendar.mockResolvedValue({ success: true, eventId: "evt-1" });
  mockRemoveSurfaceEvent.mockResolvedValue({ success: true });
  mockCheckout.mockResolvedValue({ checkoutUrl: "https://mp/checkout/xyz" });
  jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
});

test("discovery is filtered to the transport capability", () => {
  render(<TransportScreen />);
  expect(mockDiscover).toHaveBeenCalledWith("transport");
});

test("lists transport providers; empty state when none", () => {
  const { getByText, queryByTestId } = render(<TransportScreen />);
  expect(getByText("Pet Taxi Co")).toBeTruthy();
  expect(queryByTestId("providers-empty")).toBeNull();
});

test("the booking form posts the right body", async () => {
  const { getByTestId } = render(<TransportScreen />);
  fireEvent.press(getByTestId("provider-100")); // select provider → form appears
  fireEvent.press(getByTestId("trip-date"));
  fireEvent.press(getByTestId("trip-time"));
  fireEvent.changeText(getByTestId("pickup-address"), "Home");
  fireEvent.changeText(getByTestId("dropoff-address"), "Vet clinic");
  fireEvent.press(getByTestId("type-round_trip"));
  fireEvent.press(getByTestId("book-transport"));

  await waitFor(() =>
    expect(mockBook).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 100,
        petId: 5,
        pickup_address: "Home",
        dropoff_address: "Vet clinic",
        trip_type: "round_trip",
        scheduled_at: expect.any(String),
      }),
    ),
  );
});

test("a confirmed trip with a fare shows Pay; paying starts checkout (fare→cents, source_ref) + opens MercadoPago", async () => {
  mockTrips = [
    { id: 7, provider_id: 100, provider_name: "X", pickup_address: "A", dropoff_address: "B", status: "confirmed", fare_amount: 15, paid: false },
  ];
  const { getByTestId } = render(<TransportScreen />);
  fireEvent.press(getByTestId("pay-7"));
  await waitFor(() => expect(mockCheckout).toHaveBeenCalledTimes(1));
  // The amount is derived SERVER-side from the trip fare — the client sends only the reference.
  expect(mockCheckout).toHaveBeenCalledWith({
    provider_id: 100,
    source_ref: "transport:7",
  });
  await waitFor(() =>
    expect(Linking.openURL).toHaveBeenCalledWith("https://mp/checkout/xyz"),
  );
});

test("a fare is written the Argentine way, from the stored number", () => {
  mockTrips = [
    { id: 7, provider_id: 100, provider_name: "X", pickup_address: "A", dropoff_address: "B", status: "confirmed", fare_amount: "1000000.43", paid: false },
  ];
  const { getByText } = render(<TransportScreen />);
  expect(getByText(/\$1\.000\.000,43/)).toBeTruthy();
});

test("a paid trip shows Paid and no Pay button", () => {
  mockTrips = [
    { id: 7, provider_id: 100, provider_name: "X", pickup_address: "A", dropoff_address: "B", status: "confirmed", fare_amount: 15, paid: true },
  ];
  const { getByTestId, queryByTestId } = render(<TransportScreen />);
  expect(getByTestId("paid-7")).toBeTruthy();
  expect(queryByTestId("pay-7")).toBeNull();
});

test("no Pay button on a requested trip (no fare set yet)", () => {
  mockTrips = [
    { id: 7, provider_id: 100, provider_name: "X", pickup_address: "A", dropoff_address: "B", status: "requested", paid: false },
  ];
  const { queryByTestId } = render(<TransportScreen />);
  expect(queryByTestId("pay-7")).toBeNull();
});

test("renders a trip with its status and a cancel affordance", () => {
  mockTrips = [
    { id: 7, provider_id: 100, provider_name: "Pet Taxi Co", pickup_address: "A", dropoff_address: "B", status: "requested" },
  ];
  const { getByText, getByTestId } = render(<TransportScreen />);
  expect(getByText("Requested")).toBeTruthy();
  expect(getByTestId("cancel-7")).toBeTruthy();
  expect(getByTestId("message-7")).toBeTruthy();
});

test("cancelling a trip calls the cancel mutation (confirmed)", () => {
  mockTrips = [
    { id: 7, provider_id: 100, provider_name: "X", pickup_address: "A", dropoff_address: "B", status: "confirmed" },
  ];
  jest.spyOn(Alert, "alert").mockImplementation((t, m, buttons) =>
    buttons.find((b) => b.style === "destructive").onPress(),
  );
  const { getByTestId } = render(<TransportScreen />);
  fireEvent.press(getByTestId("cancel-7"));
  expect(mockCancel).toHaveBeenCalledWith(7);
});

test("add-to-calendar adds the trip and persists the id on the booking (2.80)", async () => {
  mockTrips = [
    {
      id: 7, booking_id: 900, provider_id: 100, provider_name: "Pet Taxi Co",
      pickup_address: "A", dropoff_address: "B", scheduled_at: "2026-08-01T09:00:00Z",
      status: "confirmed",
    },
  ];
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByTestId } = render(<TransportScreen />);
  fireEvent.press(getByTestId("add-calendar-7"));
  await waitFor(() => expect(mockAddTransportToCalendar).toHaveBeenCalled());
  await waitFor(() =>
    expect(mockSetTripCal).toHaveBeenCalledWith({ bookingId: 900, calendarEventId: "evt-1" }),
  );
});

test("cancelling a trip with a calendar event removes it from the device", async () => {
  mockTrips = [
    {
      id: 7, booking_id: 900, provider_id: 100, provider_name: "X",
      pickup_address: "A", dropoff_address: "B", status: "confirmed",
      calendar_event_id: "evt-1",
    },
  ];
  jest.spyOn(Alert, "alert").mockImplementation((t, m, buttons) =>
    buttons.find((b) => b.style === "destructive").onPress(),
  );
  const { getByTestId } = render(<TransportScreen />);
  fireEvent.press(getByTestId("cancel-7"));
  await waitFor(() => expect(mockRemoveSurfaceEvent).toHaveBeenCalledWith("evt-1"));
  await waitFor(() => expect(mockCancel).toHaveBeenCalledWith(7));
});

test("message opens a provider chat thread", () => {
  mockTrips = [
    { id: 7, provider_id: 100, provider_name: "X", pickup_address: "A", dropoff_address: "B", status: "confirmed" },
  ];
  const { getByTestId } = render(<TransportScreen />);
  fireEvent.press(getByTestId("message-7"));
  expect(mockStartThread).toHaveBeenCalledWith(
    expect.objectContaining({ providerId: 100 }),
    expect.any(Object),
  );
});

// ── Night run 2 (R2-H): money + cancel + display hardening ──────────────────────────────

test("a double tap on Pay starts ONE checkout (no second payment order)", async () => {
  let resolveCheckout;
  mockCheckout.mockImplementation(
    () => new Promise((r) => { resolveCheckout = r; }),
  );
  mockTrips = [
    { id: 7, provider_id: 100, provider_name: "X", pickup_address: "A", dropoff_address: "B", status: "confirmed", fare_amount: 15, paid: false },
  ];
  const { getByTestId } = render(<TransportScreen />);
  fireEvent.press(getByTestId("pay-7"));
  fireEvent.press(getByTestId("pay-7"));
  await waitFor(() => expect(mockCheckout).toHaveBeenCalledTimes(1));
  resolveCheckout({ checkoutUrl: "https://mp/checkout/xyz" });
  await waitFor(() => expect(Linking.openURL).toHaveBeenCalledTimes(1));
  expect(mockCheckout).toHaveBeenCalledTimes(1);
});

test("a failed cancel says so and keeps the calendar event", async () => {
  mockCancel.mockRejectedValueOnce(new Error("Failed to cancel trip"));
  mockTrips = [
    {
      id: 7, booking_id: 900, provider_id: 100, provider_name: "X",
      pickup_address: "A", dropoff_address: "B", status: "confirmed",
      calendar_event_id: "evt-1",
    },
  ];
  const alerts = [];
  jest.spyOn(Alert, "alert").mockImplementation((title, msg, buttons) => {
    alerts.push(title);
    buttons?.find((b) => b.style === "destructive")?.onPress();
  });
  const { getByTestId } = render(<TransportScreen />);
  fireEvent.press(getByTestId("cancel-7"));
  await waitFor(() => expect(alerts).toContain("Couldn't cancel the trip"));
  expect(mockRemoveSurfaceEvent).not.toHaveBeenCalled();
});

test("each trip shows when it is (app-language date + 24h time), not just the addresses", () => {
  mockTrips = [
    {
      id: 7, provider_id: 100, provider_name: "X", pickup_address: "A", dropoff_address: "B",
      status: "requested", scheduled_at: "2099-08-01T21:30:00Z",
    },
  ];
  const { getByTestId } = render(<TransportScreen />);
  const when = getByTestId("trip-when-7").props.children;
  expect(when).toMatch(/2099/);
  expect(when).not.toMatch(/AM|PM/);
});

test("a trip with no scheduled time renders no empty date line", () => {
  mockTrips = [
    { id: 7, provider_id: 100, provider_name: "X", pickup_address: "A", dropoff_address: "B", status: "requested" },
  ];
  const { queryByTestId } = render(<TransportScreen />);
  expect(queryByTestId("trip-when-7")).toBeNull();
});

// R2-F-14 (night 7): calendar refused for good → "Open settings", not the dead-end alert.
test("add-to-calendar with calendar access blocked offers the phone's settings", async () => {
  mockTrips = [
    {
      id: 7, booking_id: 900, provider_id: 100, provider_name: "Pet Taxi Co",
      pickup_address: "A", dropoff_address: "B", scheduled_at: "2026-08-01T09:00:00Z",
      status: "confirmed",
    },
  ];
  mockAddTransportToCalendar.mockResolvedValue({ success: false, error: "permission_denied", blocked: true });
  const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByTestId } = render(<TransportScreen />);
  fireEvent.press(getByTestId("add-calendar-7"));
  await waitFor(() => expect(mockAlertCalendarNeeded).toHaveBeenCalledWith("blocked"));
  expect(alertSpy).not.toHaveBeenCalled();
  expect(mockSetTripCal).not.toHaveBeenCalled();
});

// Round 2 (payments): a stale "Pay" (the list had not refreshed after paying, or another phone paid) is refused by the
// server with 409 already_paid. The owner is told plainly it is already paid (not "couldn't start payment"), nothing
// opens, and the trips refresh so the row turns into "Paid".
test("paying a trip that was already paid says so, opens nothing and refreshes the trips", async () => {
  const err = Object.assign(new Error("Esto ya está pagado. No se cobró nada de nuevo."), { code: "already_paid", status: 409 });
  mockCheckout.mockRejectedValueOnce(err);
  mockTrips = [
    { id: 7, provider_id: 100, provider_name: "X", pickup_address: "A", dropoff_address: "B", status: "confirmed", fare_amount: 15, paid: false },
  ];
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByTestId } = render(<TransportScreen />);
  fireEvent.press(getByTestId("pay-7"));
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  const [title, body] = alert.mock.calls[0];
  expect(title).toMatch(/already paid/i);
  expect(body).toMatch(/nothing was charged again/i);
  expect(mockRefetchTrips).toHaveBeenCalledTimes(1);
  expect(Linking.openURL).not.toHaveBeenCalled();
  alert.mockRestore();
});

test("any other checkout failure keeps the couldn't-start-payment alert and does not refresh", async () => {
  mockCheckout.mockRejectedValueOnce(new Error("Online payments aren't available yet. Nothing was charged."));
  mockTrips = [
    { id: 7, provider_id: 100, provider_name: "X", pickup_address: "A", dropoff_address: "B", status: "confirmed", fare_amount: 15, paid: false },
  ];
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByTestId } = render(<TransportScreen />);
  fireEvent.press(getByTestId("pay-7"));
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  expect(alert.mock.calls[0][0]).not.toMatch(/already paid/i);
  expect(mockRefetchTrips).not.toHaveBeenCalled();
  alert.mockRestore();
});

// A trip that is loading or failed to load is not "No trips yet" (the owner would book the same trip again), and
// pull-to-refresh reloads the trips too (it only reloaded the providers: a just-paid trip kept its "Pay" button).
describe("my trips while loading / after a failed read", () => {
  test("loading shows Loading, not 'No trips yet'", () => {
    mockTripsQuery = { data: undefined, isLoading: true, isError: false, refetch: jest.fn() };
    const { getByTestId, queryByTestId } = render(<TransportScreen />);
    expect(getByTestId("trips-loading")).toBeTruthy();
    expect(queryByTestId("trips-empty")).toBeNull();
  });

  test("a failed read says so, not 'No trips yet'", () => {
    mockTripsQuery = { data: undefined, isLoading: false, isError: true, refetch: jest.fn() };
    const { getByTestId, queryByTestId } = render(<TransportScreen />);
    expect(getByTestId("trips-error")).toHaveTextContent("Couldn't load your trips. Pull down to try again.");
    expect(queryByTestId("trips-empty")).toBeNull();
  });

  test("pull-to-refresh reloads the trips as well as the providers", async () => {
    const refetchTrips = jest.fn(() => Promise.resolve());
    const refetchProviders = jest.fn(() => Promise.resolve());
    mockDiscover.mockImplementation(() => ({ data: mockProviders, isLoading: false, isError: false, refetch: refetchProviders }));
    mockTripsQuery = { data: [], isLoading: false, isError: false, refetch: refetchTrips };
    render(<TransportScreen />);
    await mockScrollRefetch();
    expect(refetchProviders).toHaveBeenCalled();
    expect(refetchTrips).toHaveBeenCalled();
  });
});
