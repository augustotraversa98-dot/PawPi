// BOOKING DETAIL screen (My Activity → a booking, upcoming OR past). Asserts: summary fields +
// the "Paid" empty state (past), Location (name/address/directions/message), the UPCOMING
// sharing card (open the choices, list what is shared, revoke), and that COMPLETED past behavior
// (Leave a review) is unchanged. Data hooks, router, Linking/Alert, WriteReviewModal, i18n and
// chrome are mocked; i18n resolves REAL en.json.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Linking, Alert } from "react-native";

const mockPush = jest.fn();
const mockStartThread = jest.fn();
const mockUpdateGrant = jest.fn();
const mockCancelBooking = jest.fn();
let mockDetail;
let mockGrants;
let mockPets;

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: mockPush }),
  useLocalSearchParams: () => ({ id: "bk-1" }),
}));
jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
jest.mock("@/hooks/useProviders", () => ({
  useBookingDetail: () => mockDetail,
  useStartThread: () => ({ mutate: mockStartThread, isPending: false }),
  useCancelBooking: () => ({ mutate: mockCancelBooking, isPending: false }),
}));
jest.mock("@/hooks/useCareAccessGrants", () => ({
  useCareAccessGrants: () => ({ data: mockGrants }),
  useUpdateGrant: () => ({ mutate: mockUpdateGrant, isPending: false }),
}));
jest.mock("@/hooks/usePetProfile", () => ({ usePetProfile: () => ({ data: mockPets }) }));
// The sheet itself (choices, review, consent, request shape) is covered in ShareWithVetSheet.test.jsx.
jest.mock("@/components/Health/VetShare/ShareWithVetSheet", () => {
  const { View, Text } = require("react-native");
  return {
    __esModule: true,
    default: ({ pet, provider }) => (
      <View testID="vet-share-sheet">
        <Text testID="sheet-args">{JSON.stringify({ pet, provider })}</Text>
      </View>
    ),
  };
});
jest.mock("@/components/Providers/RescheduleBookingModal", () => {
  const { View } = require("react-native");
  return ({ visible }) => (visible ? <View testID="reschedule-modal" /> : null);
});
jest.mock("@/components/Providers/WriteReviewModal", () => {
  const { View, Text } = require("react-native");
  return ({ visible, providerId, petId }) =>
    visible ? (
      <View testID="write-review-modal">
        <Text testID="review-provider-id">{String(providerId)}</Text>
        <Text testID="review-pet-id">{String(petId)}</Text>
      </View>
    ) : null;
});

import BookingSummaryScreen from "./booking-summary";

const ok = (booking) => ({ data: booking, isLoading: false, isError: false, refetch: jest.fn() });

const LOCATION = {
  name: "Main Clinic",
  address: "123 Main St",
  hours_json: null,
  lat: -34.6,
  lng: -58.4,
};

const COMPLETED = {
  id: "bk-1",
  service_name: "Wellness exam",
  notes: "Vaccines updated",
  booking_status: "completed",
  status: "completed",
  appointment_date: "2026-01-01",
  appointment_time: "10:00",
  provider_id: 9,
  provider_name: "Vet A",
  provider_slug: "vet-a",
  pet_id: 3,
  pet_name: "Rex",
  paid: null,
  location: LOCATION,
};

const UPCOMING = { ...COMPLETED, booking_status: "confirmed", status: "confirmed" };

beforeEach(() => {
  mockPush.mockReset();
  mockStartThread.mockReset();
  mockUpdateGrant.mockReset();
  mockCancelBooking.mockReset();
  mockGrants = [];
  mockPets = [{ id: 3, name: "Rex" }];
  jest.spyOn(Linking, "openURL").mockImplementation(() => Promise.resolve());
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

// ── unchanged / core ─────────────────────────────────────────────────────────
test("loading: shows a spinner", () => {
  mockDetail = { data: undefined, isLoading: true, isError: false, refetch: jest.fn() };
  const { getByTestId } = render(<BookingSummaryScreen />);
  expect(getByTestId("booking-summary-loading")).toBeTruthy();
});

test("error: shows the error state", () => {
  mockDetail = { data: undefined, isLoading: false, isError: true, refetch: jest.fn() };
  const { getByTestId } = render(<BookingSummaryScreen />);
  expect(getByTestId("booking-summary-error")).toBeTruthy();
});

test("renders the summary fields and the empty 'Paid' state (no fake number)", async () => {
  mockDetail = ok(COMPLETED);
  const { getByText, getByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByText("Wellness exam")).toBeTruthy());
  expect(getByText("Vaccines updated")).toBeTruthy();
  expect(getByTestId("booking-summary-paid")).toBeTruthy();
  expect(getByText("Not recorded")).toBeTruthy();
});

test("shows the settled amount when a payment is recorded", async () => {
  mockDetail = ok({ ...COMPLETED, paid: { amount_cents: 10000, currency: "ARS" } });
  const { getByText } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByText("$100")).toBeTruthy());
});

test("a 4990-cent payment reads back as $49,90 on the confirmation", async () => {
  mockDetail = ok({ ...COMPLETED, paid: { amount_cents: 4990, currency: "ARS" } });
  const { getByText } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByText("$49,90")).toBeTruthy());
});

test("shows the booking status as a styled chip (completed → Completed)", async () => {
  mockDetail = ok(COMPLETED);
  const { getByTestId, getByText } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-status-chip")).toBeTruthy());
  expect(getByText("Completed")).toBeTruthy();
});

test("a cancelled booking reads 'Cancelled' in the status chip", async () => {
  mockDetail = ok({ ...COMPLETED, booking_status: "cancelled", status: "cancelled" });
  const { getByTestId, getByText } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-status-chip")).toBeTruthy());
  expect(getByText("Cancelled")).toBeTruthy();
});

// ── Location ────────────────────────────────────────────────────────────────
test("renders the Location section (name + address) with directions + message", async () => {
  mockDetail = ok(UPCOMING);
  const { getByTestId, getByText } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-location")).toBeTruthy());
  expect(getByText("Main Clinic")).toBeTruthy();
  expect(getByText("123 Main St")).toBeTruthy();
  expect(getByTestId("booking-summary-directions")).toBeTruthy();
  expect(getByTestId("booking-summary-message")).toBeTruthy();
});

test("Get directions opens a maps URL via Linking", async () => {
  mockDetail = ok(UPCOMING);
  const { getByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-directions")).toBeTruthy());
  fireEvent.press(getByTestId("booking-summary-directions"));
  expect(Linking.openURL).toHaveBeenCalledWith(
    expect.stringContaining("-34.6%2C-58.4"), // "lat,lng" url-encoded
  );
});

test("Message provider starts a thread and routes to provider-chat", async () => {
  mockStartThread.mockImplementation((vars, opts) =>
    opts.onSuccess({ thread: { id: 55, owner_user_id: 7 } }),
  );
  mockDetail = ok(UPCOMING);
  const { getByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-message")).toBeTruthy());
  fireEvent.press(getByTestId("booking-summary-message"));
  expect(mockStartThread).toHaveBeenCalledWith(
    { providerId: 9 },
    expect.objectContaining({ onSuccess: expect.any(Function) }),
  );
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/provider-chat",
    params: { threadId: "55", providerName: "Vet A", ownerUserId: "7" },
  });
});

// ── Share the medical record (upcoming) ──────────────────────────────────────
const sheetArgs = (getByTestId) => JSON.parse(getByTestId("sheet-args").props.children);

test("UPCOMING with no grant: 'Share medical records' opens the choices for this vet and sends nothing", async () => {
  mockDetail = ok(UPCOMING);
  const { getByTestId, getByText, queryByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-share")).toBeTruthy());
  expect(queryByTestId("booking-summary-shared")).toBeNull();
  expect(queryByTestId("vet-share-sheet")).toBeNull();
  expect(
    getByText(
      "You choose which parts Vet A can see and for how long. Nothing is shared until you review it and agree.",
    ),
  ).toBeTruthy();
  fireEvent.press(getByTestId("booking-summary-share-cta"));
  expect(sheetArgs(getByTestId)).toEqual({
    pet: { id: 3, name: "Rex", is_shared: false },
    provider: { providerId: 9, name: "Vet A" },
  });
  expect(mockUpdateGrant).not.toHaveBeenCalled();
});

test("a shared dog is passed as shared, so only the owner can share", async () => {
  mockPets = [{ id: 3, name: "Rex", is_shared: true }];
  mockDetail = ok(UPCOMING);
  const { getByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-share-cta")).toBeTruthy());
  fireEvent.press(getByTestId("booking-summary-share-cta"));
  expect(sheetArgs(getByTestId).pet.is_shared).toBe(true);
});

const ACTIVE = {
  id: 50,
  provider_id: 9,
  status: "active",
  scopes: ["record_sections"],
  sections: ["vaccines"],
  expires_at: null,
};

test("UPCOMING with an active grant: lists exactly what is shared, with Change and Revoke", async () => {
  mockGrants = [ACTIVE];
  mockDetail = ok(UPCOMING);
  const { getByTestId, getByText, queryByTestId, queryByText } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-shared")).toBeTruthy());
  expect(getByText("Vaccinations")).toBeTruthy();
  expect(queryByText("Insurance")).toBeNull();
  expect(getByText("Until you revoke it")).toBeTruthy();
  expect(queryByTestId("booking-summary-share-cta")).toBeNull();
  expect(getByTestId("booking-summary-revoke")).toBeTruthy();
  fireEvent.press(getByTestId("booking-summary-change"));
  expect(getByTestId("vet-share-sheet")).toBeTruthy();
});

test("an expired grant is shown as ended, and sharing is offered again", async () => {
  mockGrants = [{ ...ACTIVE, status: "expired", expires_at: "2000-01-01T12:00:00Z" }];
  mockDetail = ok(UPCOMING);
  const { getByTestId, getByText, queryByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-share-cta")).toBeTruthy());
  expect(queryByTestId("booking-summary-shared")).toBeNull();
  expect(getByText(/^Ended on .*2000$/)).toBeTruthy();
});

test("a pending request is mentioned and is not shown as shared", async () => {
  mockGrants = [{ ...ACTIVE, status: "pending", scopes: ["medical_read"], sections: null }];
  mockDetail = ok(UPCOMING);
  const { getByTestId, queryByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-requested")).toBeTruthy());
  expect(queryByTestId("booking-summary-shared")).toBeNull();
});

test("Revoke confirms then revokes the grant", async () => {
  // Auto-confirm: invoke the destructive button in the Alert.
  Alert.alert.mockImplementation((title, body, buttons) => {
    buttons.find((b) => b.style === "destructive").onPress();
  });
  mockGrants = [ACTIVE];
  mockDetail = ok(UPCOMING);
  const { getByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-revoke")).toBeTruthy());
  fireEvent.press(getByTestId("booking-summary-revoke"));
  expect(Alert.alert).toHaveBeenCalled();
  expect(mockUpdateGrant).toHaveBeenCalledWith({ grantId: 50, action: "revoke" }, expect.any(Object));
});

test("Cancel booking confirms, then cancels this booking", async () => {
  Alert.alert.mockImplementation((title, body, buttons) => {
    buttons.find((b) => b.style === "destructive").onPress();
  });
  mockDetail = ok({ ...UPCOMING, payment_state: "in_person" });
  const { getByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-cancel")).toBeTruthy());
  fireEvent.press(getByTestId("booking-summary-cancel"));
  expect(Alert.alert).toHaveBeenCalledWith("Cancel this booking?", expect.any(String), expect.any(Array));
  expect(mockCancelBooking).toHaveBeenCalledWith({ bookingId: "bk-1" }, expect.any(Object));
});

test("Cancel is not offered for a paid, completed or released booking", async () => {
  for (const b of [
    { ...UPCOMING, payment_state: "paid" },
    COMPLETED,
    { ...UPCOMING, booking_status: "requested", payment_state: "expired" },
  ]) {
    mockDetail = ok(b);
    const { queryByTestId, unmount } = render(<BookingSummaryScreen />);
    await waitFor(() => expect(queryByTestId("booking-summary-cancel")).toBeNull());
    unmount();
  }
});

test("the business's per-service switches decide Cancel and Change time", async () => {
  // A paid booking the business lets clients cancel and move: both offered.
  mockDetail = ok({ ...UPCOMING, payment_state: "paid", can_cancel: true, can_reschedule: true });
  const first = render(<BookingSummaryScreen />);
  await waitFor(() => expect(first.getByTestId("booking-summary-cancel")).toBeTruthy());
  expect(first.getByTestId("booking-summary-reschedule")).toBeTruthy();
  fireEvent.press(first.getByTestId("booking-summary-reschedule"));
  expect(first.getByTestId("reschedule-modal")).toBeTruthy();
  first.unmount();

  // Neither allowed: no buttons, and a line telling the owner to message the business.
  mockDetail = ok({ ...UPCOMING, payment_state: "in_person", can_cancel: false, can_reschedule: false });
  const second = render(<BookingSummaryScreen />);
  await waitFor(() => expect(second.getByTestId("booking-summary-changes-locked")).toBeTruthy());
  expect(second.queryByTestId("booking-summary-cancel")).toBeNull();
  expect(second.queryByTestId("booking-summary-reschedule")).toBeNull();
  second.unmount();
});

test("cancelling a paid booking says the business decides the refund", async () => {
  Alert.alert.mockImplementation(() => {});
  mockDetail = ok({ ...UPCOMING, payment_state: "paid", can_cancel: true });
  const { getByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-cancel")).toBeTruthy());
  fireEvent.press(getByTestId("booking-summary-cancel"));
  expect(Alert.alert.mock.calls[0][1]).toMatch(/refund/i);
});

test("a cancelled booking paid online shows the refund is pending", async () => {
  mockDetail = ok({ ...UPCOMING, booking_status: "cancelled", status: "cancelled", payment_state: "paid", refund_pending: true });
  const { getByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-payment")).toBeTruthy());
});

test("share section is HIDDEN for a completed booking (past behavior)", async () => {
  mockDetail = ok(COMPLETED);
  const { getByText, queryByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByText("Wellness exam")).toBeTruthy());
  expect(queryByTestId("booking-summary-share")).toBeNull();
});

// ── Review (completed) — unchanged ────────────────────────────────────────────
test("Leave a review shows for a completed booking and opens the modal", async () => {
  mockDetail = ok(COMPLETED);
  const { getByTestId, queryByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-review")).toBeTruthy());
  expect(queryByTestId("write-review-modal")).toBeNull();
  fireEvent.press(getByTestId("booking-summary-review"));
  expect(getByTestId("write-review-modal")).toBeTruthy();
  expect(getByTestId("review-provider-id").props.children).toBe("9");
  expect(getByTestId("review-pet-id").props.children).toBe("3");
});

test("Leave a review is HIDDEN for an upcoming booking (only completed)", async () => {
  mockDetail = ok(UPCOMING);
  const { getByText, queryByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByText("Wellness exam")).toBeTruthy());
  expect(queryByTestId("booking-summary-review")).toBeNull();
});

test("View provider routes to the storefront by slug", async () => {
  mockDetail = ok(COMPLETED);
  const { getByTestId } = render(<BookingSummaryScreen />);
  await waitFor(() => expect(getByTestId("booking-summary-view-provider")).toBeTruthy());
  fireEvent.press(getByTestId("booking-summary-view-provider"));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/service/provider",
    params: { slug: "vet-a" },
  });
});