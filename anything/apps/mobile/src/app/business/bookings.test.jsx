// Business mode v2 → Bookings tab. Proves:
//   • the agenda lists UPCOMING active reservations (requested/confirmed, date >= today),
//     chronological, hiding declined/cancelled;
//   • a requested booking shows Confirm/Decline; Confirm calls the status update with action
//     'confirm' bound to the active provider; a confirmed booking shows neither button;
//   • empty state when there are no upcoming reservations.
// The provider/bookings hooks are mocked so the test drives the screen logic directly.

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());

// RefreshableScrollView double — records the refetch prop and exposes a "pull" affordance that
// re-runs it (single fn OR array), so the test can prove the content scroller is refresh-wired.
const mockRefreshable = { props: null };
jest.mock("@/components/RefreshableScrollView", () => {
  const { ScrollView, Text, TouchableOpacity } = require("react-native");
  return {
    RefreshableScrollView: (props) => {
      mockRefreshable.props = props;
      const { refetch, children, ...rest } = props;
      const pull = () => (Array.isArray(refetch) ? refetch : [refetch]).forEach((fn) => fn && fn());
      return (
        <ScrollView {...rest} testID="refreshable-scroll">
          <TouchableOpacity testID="pull-to-refresh" onPress={pull}>
            <Text>PULL</Text>
          </TouchableOpacity>
          {children}
        </ScrollView>
      );
    },
  };
});

const mockPush = jest.fn();
let mockParams = {};
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }), useLocalSearchParams: () => mockParams }));

// Active provider (resolved) — the screen reads useActiveProvider.
const mockActive = { activeProvider: { id: 7, name: "City Vets", logo_url: null }, providers: [], isLoading: false };
jest.mock("@/hooks/useActiveProvider", () => ({
  useActiveProvider: () => mockActive,
  __esModule: true,
  default: () => mockActive,
}));

// Bookings read + the action mutation.
const mockBookings = { data: [], isLoading: false, isError: false, refetch: jest.fn() };
const mockActionMutate = jest.fn();
const mockAction = { mutate: mockActionMutate, isPending: false, boundId: null };
jest.mock("@/hooks/useProviders", () => ({
  useProviderBookings: () => mockBookings,
  useBookingAction: (id) => {
    mockAction.boundId = id;
    return mockAction;
  },
}));

// Freeze "today" for the upcoming filter (canonical date compare).
jest.mock("@/utils/canonicalDateTime", () => ({
  toCanonicalDate: () => "2026-08-12",
  formatDisplayDate: (d) => `D:${d}`,
  formatDisplayTime: (tm) => `T:${tm}`,
}));

import BusinessBookings from "./bookings";

beforeEach(() => {
  mockActionMutate.mockReset();
  mockPush.mockReset();
  mockBookings.data = [];
  mockBookings.isError = false;
  mockBookings.refetch = jest.fn();
  mockRefreshable.props = null;
  mockActive.activeProvider = { id: 7, name: "City Vets", logo_url: null };
  mockParams = {};
});

test("lists upcoming active reservations chronologically, hiding declined/past", () => {
  mockBookings.data = [
    { id: 1, appointment_date: "2026-08-20", appointment_time: "10:00", booking_status: "confirmed", service_name: "Grooming", pet_name: "Rex", owner_name: "Ana" },
    { id: 2, appointment_date: "2026-08-14", appointment_time: "09:00", booking_status: "requested", service_name: "Checkup", pet_name: "Milo", owner_name: "Bob" },
    { id: 3, appointment_date: "2026-08-15", appointment_time: "12:00", booking_status: "declined", service_name: "Old", pet_name: "Zoe", owner_name: "Cid" },
    { id: 4, appointment_date: "2026-08-01", appointment_time: "12:00", booking_status: "confirmed", service_name: "Past", pet_name: "Fido", owner_name: "Dee" },
  ];

  const { getByTestId, queryByTestId, toJSON } = render(<BusinessBookings />);

  expect(getByTestId("business-booking-2")).toBeTruthy(); // requested Aug14
  expect(getByTestId("business-booking-1")).toBeTruthy(); // confirmed Aug20
  expect(queryByTestId("business-booking-3")).toBeNull(); // declined hidden
  expect(queryByTestId("business-booking-4")).toBeNull(); // past (Aug01) hidden

  // Chronological: the earlier Aug14 card is serialized before the Aug20 card.
  const tree = JSON.stringify(toJSON());
  expect(tree.indexOf("business-booking-2")).toBeLessThan(
    tree.indexOf("business-booking-1"),
  );
});

test("Confirm on a requested booking calls the status update with action 'confirm'", () => {
  mockBookings.data = [
    { id: 2, appointment_date: "2026-08-14", appointment_time: "09:00", booking_status: "requested", service_name: "Checkup", pet_name: "Milo", owner_name: "Bob" },
  ];

  const { getByTestId } = render(<BusinessBookings />);
  expect(mockAction.boundId).toBe(7); // action hook bound to the active provider

  fireEvent.press(getByTestId("business-booking-confirm-2"));
  expect(mockActionMutate).toHaveBeenCalledWith(
    { appointmentId: 2, action: "confirm" },
    expect.any(Object),
  );
});

test("a quick double tap on Confirm sends ONE update; after it settles Confirm works again", () => {
  mockActionMutate.mockClear();
  mockBookings.data = [
    { id: 2, appointment_date: "2026-08-14", appointment_time: "09:00", booking_status: "requested", service_name: "Checkup", pet_name: "Milo", owner_name: "Bob" },
  ];
  const { getByTestId } = render(<BusinessBookings />);
  fireEvent.press(getByTestId("business-booking-confirm-2"));
  fireEvent.press(getByTestId("business-booking-confirm-2"));
  expect(mockActionMutate).toHaveBeenCalledTimes(1);
  mockActionMutate.mock.calls[0][1].onSettled();
  fireEvent.press(getByTestId("business-booking-confirm-2"));
  expect(mockActionMutate).toHaveBeenCalledTimes(2);
});

test("a confirmed booking shows no Confirm/Decline buttons", () => {
  mockBookings.data = [
    { id: 1, appointment_date: "2026-08-20", appointment_time: "10:00", booking_status: "confirmed", service_name: "Grooming", pet_name: "Rex", owner_name: "Ana" },
  ];
  const { queryByTestId } = render(<BusinessBookings />);
  expect(queryByTestId("business-booking-confirm-1")).toBeNull();
  expect(queryByTestId("business-booking-decline-1")).toBeNull();
});

test("empty state when there are no upcoming reservations", () => {
  mockBookings.data = [];
  const { getByText } = render(<BusinessBookings />);
  expect(getByText("No upcoming bookings")).toBeTruthy();
});

test("a walker booking shows 'Start walk' → opens the walker workspace", () => {
  mockBookings.data = [
    { id: 5, capability: "walker", appointment_date: "2026-08-14", appointment_time: "09:00", booking_status: "confirmed", service_name: "Walk", pet_name: "Rex", owner_name: "Ana" },
  ];
  const { getByTestId, getByText } = render(<BusinessBookings />);
  expect(getByText("Start walk")).toBeTruthy();
  fireEvent.press(getByTestId("business-booking-start-walk-5"));
  expect(mockPush).toHaveBeenCalledWith("/walker-walks");
});

test("the agenda scroller is refresh-wired; a pull re-runs the bookings refetch", () => {
  mockBookings.data = [
    { id: 2, appointment_date: "2026-08-14", appointment_time: "09:00", booking_status: "requested", service_name: "Checkup", pet_name: "Milo", owner_name: "Bob" },
  ];

  const { getByTestId } = render(<BusinessBookings />);
  // The content scroller is the RefreshableScrollView, wired to the screen's single refetch.
  expect(getByTestId("refreshable-scroll")).toBeTruthy();
  expect(mockRefreshable.props.refetch).toBe(mockBookings.refetch);

  fireEvent.press(getByTestId("pull-to-refresh"));
  expect(mockBookings.refetch).toHaveBeenCalledTimes(1);
});

test("a non-walker booking has no 'Start walk' affordance", () => {
  mockBookings.data = [
    { id: 6, capability: "vet", appointment_date: "2026-08-14", appointment_time: "09:00", booking_status: "confirmed", service_name: "Checkup", pet_name: "Milo", owner_name: "Bob" },
  ];
  const { queryByTestId } = render(<BusinessBookings />);
  expect(queryByTestId("business-booking-start-walk-6")).toBeNull();
});

// R4-1-05: the bookings route sends owner_name = NULLIF(BTRIM(full_name), '') — null for a customer with no name.
// The row's person icon must not sit next to an empty label.
test("a booking whose customer has no name shows the neutral 'Customer' label", () => {
  mockBookings.data = [
    { id: 7, appointment_date: "2026-08-20", appointment_time: "10:00", booking_status: "confirmed", service_name: "Grooming", pet_name: "Rex", owner_name: null },
  ];
  const { getByTestId } = render(<BusinessBookings />);
  expect(getByTestId("business-booking-7")).toHaveTextContent(/Customer/);
});

// The agenda is polled every 20 s. A failed poll on a flaky connection keeps `data` and flips isError: the bookings
// already on screen (with their Confirm / Decline buttons) must stay instead of being swapped for the error.
test("a failed background poll keeps the bookings on screen; the error shows only with nothing cached", () => {
  mockBookings.data = [
    { id: 2, appointment_date: "2026-08-14", appointment_time: "09:00", booking_status: "requested", service_name: "Checkup", pet_name: "Milo", owner_name: "Bob" },
  ];
  mockBookings.isError = true;
  const { getByText, queryByTestId, rerender } = render(<BusinessBookings />);
  expect(getByText("Checkup")).toBeTruthy();
  expect(queryByTestId("business-bookings-retry")).toBeNull();

  mockBookings.data = undefined;
  rerender(<BusinessBookings />);
  expect(queryByTestId("business-bookings-retry")).toBeTruthy();
});

test("opened from a notification about one booking: it sits first, even when cancelled, and is not listed twice", () => {
  mockBookings.data = [
    { id: 1, appointment_date: "2026-08-20", appointment_time: "10:00", booking_status: "confirmed", service_name: "Grooming", pet_name: "Rex", owner_name: "Ana" },
    { id: 2, appointment_date: "2026-08-14", appointment_time: "09:00", booking_status: "requested", service_name: "Checkup", pet_name: "Milo", owner_name: "Bob" },
    { id: 3, appointment_date: "2026-08-15", appointment_time: "12:00", booking_status: "cancelled", service_name: "Gone", pet_name: "Zoe", owner_name: "Cid" },
  ];
  mockParams = { bookingId: "3" };
  const first = render(<BusinessBookings />);
  const tree = JSON.stringify(first.toJSON());
  expect(first.getByTestId("business-booking-3")).toBeTruthy();
  expect(tree.indexOf("business-booking-3")).toBeLessThan(tree.indexOf("business-booking-2"));
  first.unmount();

  mockParams = { bookingId: "1" };
  const { getAllByTestId } = render(<BusinessBookings />);
  expect(getAllByTestId("business-booking-1")).toHaveLength(1);
});
