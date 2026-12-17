import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, within } from "@testing-library/react";

// ProviderCalendar (ticket 2.24): the data + action hooks are mocked so this isolates
// grid placement and the detail-popover actions (no DB / react-query / router).
vi.mock("react-router", () => ({
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("../hooks/useProviders", () => ({
  useProviderBookingsCalendar: vi.fn(),
  useBookingAction: vi.fn(),
  useProviderStaff: vi.fn(),
  useProvider: vi.fn(),
  useProviderCalendarEntries: vi.fn(),
  useSaveCalendarEntry: vi.fn(),
  useDeleteCalendarEntry: vi.fn(),
  useRescheduleBooking: vi.fn(),
  useCalendarClients: vi.fn(),
  useProviderServices: vi.fn(),
  useAvailabilityWindows: vi.fn(),
}));
vi.mock("../hooks/useClinicRecords", () => ({
  useAppointmentsOffCalendar: vi.fn(() => ({ data: [] })),
  useSaveAppointment: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The "connect a calendar" box under the grid has its own tests (ProviderCalendarFeeds.test.jsx).
vi.mock("./ProviderCalendarFeeds", () => ({
  default: ({ embedded }) => <div data-testid="calendar-feeds" data-embedded={String(embedded)} />,
}));

import {
  useProviderBookingsCalendar,
  useBookingAction,
  useProviderStaff,
  useProvider,
  useProviderCalendarEntries,
  useSaveCalendarEntry,
  useDeleteCalendarEntry,
  useRescheduleBooking,
  useCalendarClients,
  useProviderServices,
  useAvailabilityWindows,
} from "../hooks/useProviders";
import { useAppointmentsOffCalendar } from "../hooks/useClinicRecords";
import ProviderCalendar from "./ProviderCalendar";

const ANCHOR = new Date(2026, 5, 17, 9, 0); // Wed 2026-06-17

// jsdom has no PointerEvent: a MouseEvent that also carries pointerId / pointerType, so drags can be driven.
if (typeof window.PointerEvent === "undefined") {
  window.PointerEvent = class PointerEvent extends MouseEvent {
    constructor(type, init = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
      this.pointerType = init.pointerType ?? "mouse";
    }
  };
}

const BOOKING = {
  id: 9,
  start_at: new Date(2026, 5, 16, 14, 0).toISOString(), // Tue 2pm, in the week
  end_at: new Date(2026, 5, 16, 14, 30).toISOString(),
  booking_status: "requested",
  pet_name: "Rex",
  pet_species: "Dog",
  owner_name: "Jane Doe",
  service_name: "Checkup",
  location_name: "Main",
  location_address: "1 St",
  value_cents: 5000,
  value_currency: "ARS",
  paid: true,
};

// A booking on the same Tue as BOOKING but a given status/hour, so all sit in-week.
function bookingWith(id, status, hour, pet) {
  return {
    ...BOOKING,
    id,
    booking_status: status,
    pet_name: pet,
    start_at: new Date(2026, 5, 16, hour, 0).toISOString(),
    end_at: new Date(2026, 5, 16, hour, 30).toISOString(),
  };
}

const mutateMock = vi.fn();
const saveMock = vi.fn();
const deleteMock = vi.fn();
const rescheduleMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  useAppointmentsOffCalendar.mockReturnValue({ data: [] });
  useBookingAction.mockReturnValue({ mutate: mutateMock, isPending: false });
  useProviderStaff.mockReturnValue({ data: [] });
  useProvider.mockReturnValue({
    data: { provider: { time_zone: "America/Argentina/Buenos_Aires" } },
  });
  useProviderCalendarEntries.mockReturnValue({ data: { entries: [], available: true } });
  useSaveCalendarEntry.mockReturnValue({ mutate: saveMock, isPending: false });
  useDeleteCalendarEntry.mockReturnValue({ mutate: deleteMock, isPending: false });
  useRescheduleBooking.mockReturnValue({ mutate: rescheduleMock, isPending: false });
  useCalendarClients.mockReturnValue({ data: [] });
  useProviderServices.mockReturnValue({ data: [] });
  useAvailabilityWindows.mockReturnValue({ data: undefined }); // hours unknown → nothing greyed
});

// Vet Krauss's hours: Mon–Fri 09:00–18:00, weekends closed.
const KRAUSS_HOURS = {
  windows: [0, 1, 2, 3, 4].map((weekday, i) => ({
    id: i + 1,
    weekday,
    start_time: "09:00:00",
    end_time: "18:00:00",
    active: true,
  })),
};

describe("ProviderCalendar, appointments from another system", () => {
  it("lists the ones without a time over their day, puts the past ones in their place, and opens them to correct", () => {
    useProviderBookingsCalendar.mockReturnValue({ data: [] });
    const one = { imported: true, booking_status: null, appointment_date: "2026-06-16", appointment_time: null, start_at: null };
    useAppointmentsOffCalendar.mockReturnValue({
      data: [
        { ...one, id: "imp-1", appointment_id: 1, pet_name: "Toby", owner_name: "Valeria" },
        { ...one, id: "imp-2", appointment_id: 2, pet_name: "Luna", appointment_time: "10:00", start_at: "2026-06-16T13:00:00Z", end_at: "2026-06-16T13:30:00Z" },
      ],
    });
    render(<ProviderCalendar providerId={3} initialAnchor={ANCHOR} />);
    expect(useAppointmentsOffCalendar).toHaveBeenCalledWith(3, "2026-06-15", "2026-06-22");
    const untimed = screen.getByTestId("calendar-untimed");
    expect(untimed).toHaveTextContent("No time");
    expect(untimed).not.toHaveTextContent("Luna");
    expect(screen.getByTestId("calendar-entry")).toHaveTextContent("Luna");
    fireEvent.click(within(untimed).getByRole("button", { name: "Toby" }));
    expect(screen.getByRole("dialog", { name: "Toby" })).toBeInTheDocument();
    expect(screen.getByLabelText("Date")).toHaveValue("2026-06-16");
    expect(screen.getByLabelText("Status")).toHaveValue("");
  });

  it("goes straight to a date: year, month, day", () => {
    useProviderBookingsCalendar.mockReturnValue({ data: [] });
    render(<ProviderCalendar providerId={3} initialAnchor={ANCHOR} />);
    fireEvent.click(screen.getByLabelText("Jump to a date"));
    fireEvent.click(screen.getByRole("button", { name: "2026" }));
    fireEvent.click(screen.getByRole("button", { name: "Feb" }));
    fireEvent.click(screen.getByRole("button", { name: /February 18, 2026/ }));
    expect(useAppointmentsOffCalendar).toHaveBeenLastCalledWith(3, "2026-02-16", "2026-02-23");
    expect(screen.getByLabelText("Jump to a date")).toHaveTextContent("Feb 2026");
    fireEvent.click(screen.getByLabelText("Jump to a date"));
    fireEvent.click(screen.getByRole("button", { name: "2027" }));
    fireEvent.click(screen.getByRole("button", { name: "Mar" }));
    fireEvent.click(screen.getByRole("button", { name: /March 3, 2027/ }));
    expect(useAppointmentsOffCalendar).toHaveBeenLastCalledWith(3, "2027-03-01", "2027-03-08");
  });
});

describe("ProviderCalendar business hours", () => {
  const withBookings = (data) =>
    useProviderBookingsCalendar.mockReturnValue({ data, isLoading: false, isError: false });

  it("greys out the times and days outside the business hours", () => {
    useAvailabilityWindows.mockReturnValue({ data: KRAUSS_HOURS });
    withBookings([]);
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    const days = screen.getAllByTestId("calendar-day");
    // Weekday (Tue): before 09:00 and after 18:00 → two grey bands. Saturday: the whole day.
    expect(within(days[1]).getAllByTestId("calendar-closed")).toHaveLength(2);
    expect(within(days[5]).getAllByTestId("calendar-closed")).toHaveLength(1);
    expect(screen.getAllByText("Closed")).toHaveLength(2); // Sat + Sun headers
  });

  it("greys nothing when no business hours are set", () => {
    withBookings([]);
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    expect(screen.queryAllByTestId("calendar-closed")).toHaveLength(0);
  });

  it("flags a booking outside the hours, not one inside them", () => {
    useAvailabilityWindows.mockReturnValue({ data: KRAUSS_HOURS });
    withBookings([bookingWith(1, "confirmed", 14, "Inside"), bookingWith(2, "confirmed", 23, "Late")]);
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    const [inside, late] = screen.getAllByTestId("calendar-booking");
    expect(within(inside).queryByTestId("calendar-outside-hours")).toBeNull();
    expect(within(late).getByText("Outside hours")).toBeTruthy();
  });

  it("adding something outside the hours is allowed, with a clear note", () => {
    useAvailabilityWindows.mockReturnValue({ data: KRAUSS_HOURS });
    withBookings([]);
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    // Saturday (column 5), top of the grid.
    fireEvent.click(screen.getAllByTestId("calendar-day")[5], { clientY: 0 });
    const dialog = within(screen.getByRole("dialog", { name: "Add to the calendar" }));
    expect(dialog.getByTestId("outside-hours-note").textContent).toMatch(/outside your business hours/i);
    expect(dialog.getByRole("button", { name: "Save" })).not.toBeDisabled();
  });
});

describe("ProviderCalendar", () => {
  it("places a booking on the grid and opens its detail popover", () => {
    useProviderBookingsCalendar.mockReturnValue({
      data: [BOOKING],
      isLoading: false,
      isError: false,
    });

    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);

    // The booking chip is on the grid.
    const chips = screen.getAllByTestId("calendar-booking");
    expect(chips).toHaveLength(1);
    expect(within(chips[0]).getByText("Rex")).toBeTruthy();

    // Click it → the detail dialog shows the full booking-context info.
    fireEvent.click(chips[0]);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Jane Doe")).toBeTruthy();
    expect(within(dialog).getByText(/Main/)).toBeTruthy();
    expect(within(dialog).getByText(/Paid/)).toBeTruthy();
  });

  it("opens straight on a linked booking (from Historias clínicas), once", () => {
    useProviderBookingsCalendar.mockReturnValue({ data: [BOOKING], isLoading: false, isError: false });
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} openBookingId={String(BOOKING.id)} />);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Jane Doe")).toBeTruthy();
  });

  it("opens no detail without a linked booking", () => {
    useProviderBookingsCalendar.mockReturnValue({ data: [BOOKING], isLoading: false, isError: false });
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the detail Confirm action calls the existing booking-action mutation", () => {
    useProviderBookingsCalendar.mockReturnValue({
      data: [BOOKING],
      isLoading: false,
      isError: false,
    });

    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    fireEvent.click(screen.getAllByTestId("calendar-booking")[0]);

    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /confirm/i }));

    expect(mutateMock).toHaveBeenCalledTimes(1);
    expect(mutateMock.mock.calls[0][0]).toMatchObject({
      appointmentId: 9,
      action: "confirm",
    });
  });

  it("shows an empty state when there are no bookings (no fakes)", () => {
    useProviderBookingsCalendar.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    });

    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    expect(screen.getByText(/No bookings this week/i)).toBeTruthy();
    expect(screen.queryAllByTestId("calendar-booking")).toHaveLength(0);
  });

  it("hides declined + cancelled from the grid; keeps requested + confirmed + completed", () => {
    useProviderBookingsCalendar.mockReturnValue({
      data: [
        bookingWith(1, "requested", 9, "ReqPet"),
        bookingWith(2, "confirmed", 10, "ConfPet"),
        bookingWith(3, "completed", 11, "DonePet"),
        bookingWith(4, "declined", 12, "DeclPet"),
        bookingWith(5, "cancelled", 13, "CancPet"),
      ],
      isLoading: false,
      isError: false,
    });

    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);

    // Only the three non-terminal-negative statuses render.
    expect(screen.getAllByTestId("calendar-booking")).toHaveLength(3);
    expect(screen.getByText("ReqPet")).toBeTruthy();
    expect(screen.getByText("ConfPet")).toBeTruthy();
    expect(screen.getByText("DonePet")).toBeTruthy();
    expect(screen.queryByText("DeclPet")).toBeNull();
    expect(screen.queryByText("CancPet")).toBeNull();
  });

  it("renders a completed booking muted (read-only)", () => {
    useProviderBookingsCalendar.mockReturnValue({
      data: [bookingWith(3, "completed", 11, "DonePet")],
      isLoading: false,
      isError: false,
    });

    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    const chip = screen.getByTestId("calendar-booking");
    expect(chip.className).toContain("opacity-70");
  });

  it("renders a 60-min booking about twice the block height of a 30-min booking (proportional)", () => {
    useProviderBookingsCalendar.mockReturnValue({
      data: [
        {
          ...BOOKING,
          id: 1,
          pet_name: "HalfHour",
          start_at: new Date(2026, 5, 16, 9, 0).toISOString(),
          end_at: new Date(2026, 5, 16, 9, 30).toISOString(),
        },
        {
          ...BOOKING,
          id: 2,
          pet_name: "FullHour",
          start_at: new Date(2026, 5, 16, 10, 0).toISOString(),
          end_at: new Date(2026, 5, 16, 11, 0).toISOString(),
        },
      ],
      isLoading: false,
      isError: false,
    });

    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    const blocks = screen.getAllByTestId("calendar-booking");
    expect(blocks).toHaveLength(2);

    const heightOf = (name) =>
      parseFloat(
        blocks.find((el) => within(el).queryByText(name)).style.height,
      );
    const half = heightOf("HalfHour");
    const full = heightOf("FullHour");
    expect(full).toBeGreaterThan(half);
    expect(full).toBeCloseTo(2 * half, 1); // duration drives height
  });

  it("lays two time-overlapping bookings side-by-side (both visible, neither hidden)", () => {
    useProviderBookingsCalendar.mockReturnValue({
      data: [
        {
          ...BOOKING,
          id: 1,
          pet_name: "OverlapA",
          start_at: new Date(2026, 5, 16, 9, 0).toISOString(),
          end_at: new Date(2026, 5, 16, 10, 0).toISOString(),
        },
        {
          ...BOOKING,
          id: 2,
          pet_name: "OverlapB",
          start_at: new Date(2026, 5, 16, 9, 30).toISOString(),
          end_at: new Date(2026, 5, 16, 10, 30).toISOString(),
        },
      ],
      isLoading: false,
      isError: false,
    });

    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    const blocks = screen.getAllByTestId("calendar-booking");
    expect(blocks).toHaveLength(2);
    // Both blocks are present (neither covers the other).
    expect(screen.getByText("OverlapA")).toBeTruthy();
    expect(screen.getByText("OverlapB")).toBeTruthy();
    // Side-by-side: two distinct lane offsets, each half width.
    const lefts = blocks.map((el) => el.style.left);
    expect(new Set(lefts)).toEqual(new Set(["0%", "50%"]));
  });

  it("the popover uses shared bookingActions: requested → Confirm + Decline + Assign, no Cancel", () => {
    useProviderBookingsCalendar.mockReturnValue({
      data: [bookingWith(1, "requested", 9, "ReqPet")],
      isLoading: false,
      isError: false,
    });

    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    fireEvent.click(screen.getByTestId("calendar-booking"));
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByRole("button", { name: /confirm/i })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /decline/i })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /assign/i })).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", { name: /cancel/i }),
    ).toBeNull();
  });

  it("the popover uses shared bookingActions: confirmed → Cancel, not Confirm", () => {
    useProviderBookingsCalendar.mockReturnValue({
      data: [bookingWith(2, "confirmed", 10, "ConfPet")],
      isLoading: false,
      isError: false,
    });

    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    fireEvent.click(screen.getByTestId("calendar-booking"));
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByRole("button", { name: /cancel/i })).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", { name: /confirm/i }),
    ).toBeNull();
  });

  it("a completed booking's popover shows no state-changing actions and no dead-end", () => {
    useProviderBookingsCalendar.mockReturnValue({
      data: [bookingWith(3, "completed", 11, "DonePet")],
      isLoading: false,
      isError: false,
    });

    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    fireEvent.click(screen.getByTestId("calendar-booking"));
    const dialog = screen.getByRole("dialog");

    for (const name of [/confirm/i, /decline/i, /cancel/i, /assign/i]) {
      expect(within(dialog).queryByRole("button", { name })).toBeNull();
    }
    // Graceful read-only view — not the old "No actions available" dead-end.
    expect(within(dialog).queryByText("No actions available")).toBeNull();
    expect(within(dialog).getByText("Read-only booking")).toBeTruthy();
  });

  it("renders the popover when in the provider's timezone and shows the #id", () => {
    // A fixed UTC instant that lands in business hours in BOTH the CI runner (UTC,
    // hour 15) and dev (Buenos Aires −03, hour 12) so the chip always places on the
    // grid; the popover `when` is formatted with the explicit provider zone → 12:00.
    useProviderBookingsCalendar.mockReturnValue({
      data: [
        {
          ...BOOKING,
          id: 42,
          booking_status: "confirmed",
          start_at: "2026-06-16T15:00:00.000Z",
          end_at: "2026-06-16T15:30:00.000Z",
        },
      ],
      isLoading: false,
      isError: false,
    });

    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    fireEvent.click(screen.getByTestId("calendar-booking"));
    const dialog = screen.getByRole("dialog");

    // 15:00Z in America/Argentina/Buenos_Aires (−03) is 12:00.
    expect(within(dialog).getByText("16 Jun 2026 · 12:00")).toBeTruthy();
    expect(within(dialog).getByText("#42")).toBeTruthy();
  });

  // ── editing: quick-add, hand-added entries, drag to move ────────────────────
  const noBookings = () =>
    useProviderBookingsCalendar.mockReturnValue({ data: [], isLoading: false, isError: false });
  const withBooking = (overrides = {}) =>
    useProviderBookingsCalendar.mockReturnValue({
      data: [
        {
          ...BOOKING,
          booking_status: "confirmed",
          start_at: "2026-06-16T15:00:00.000Z", // 12:00 in Buenos Aires
          end_at: "2026-06-16T15:30:00.000Z",
          ...overrides,
        },
      ],
      isLoading: false,
      isError: false,
    });

  it("a click on an empty time opens quick-add at that time and saves an appointment", () => {
    noBookings();
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    // Tue 16 (column 1), at the top of the grid = 07:00 provider time.
    fireEvent.click(screen.getAllByTestId("calendar-day")[1], { clientY: 0 });
    const dialog = within(screen.getByRole("dialog", { name: "Add to the calendar" }));
    expect(dialog.getByDisplayValue("2026-06-16")).toBeTruthy();
    expect(dialog.getByDisplayValue("07:00")).toBeTruthy();
    expect(dialog.getByDisplayValue("07:30")).toBeTruthy();

    fireEvent.change(dialog.getByPlaceholderText("Name, or search past clients"), {
      target: { value: "Ana Pérez" },
    });
    fireEvent.change(dialog.getByLabelText("Email"), { target: { value: "ana@example.com" } });
    fireEvent.change(dialog.getByPlaceholderText("Pet's name"), { target: { value: "Toby" } });
    expect(dialog.getByLabelText("Email Ana Pérez the appointment details")).toBeChecked();
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(saveMock.mock.calls[0][0]).toMatchObject({
      kind: "appointment",
      starts_at: "2026-06-16T10:00:00.000Z",
      ends_at: "2026-06-16T10:30:00.000Z",
      client_name: "Ana Pérez",
      client_email: "ana@example.com",
      pet_name: "Toby",
      notify_client: true,
      lang: "en",
    });
  });

  it("can block time instead", () => {
    noBookings();
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    fireEvent.click(screen.getAllByTestId("calendar-day")[2], { clientY: 0 });
    const dialog = within(screen.getByRole("dialog", { name: "Add to the calendar" }));
    fireEvent.click(dialog.getByRole("tab", { name: "Block time" }));
    fireEvent.change(dialog.getByPlaceholderText("Lunch, surgery, day off…"), {
      target: { value: "Surgery" },
    });
    fireEvent.click(dialog.getByLabelText("All day"));
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(saveMock.mock.calls[0][0]).toMatchObject({
      kind: "block",
      title: "Surgery",
      starts_at: "2026-06-17T03:00:00.000Z",
      ends_at: "2026-06-18T03:00:00.000Z",
    });
    expect(saveMock.mock.calls[0][0]).not.toHaveProperty("client_name");
  });

  it("does not open quick-add before the calendar can store entries", async () => {
    const { toast } = await import("sonner");
    noBookings();
    useProviderCalendarEntries.mockReturnValue({ data: { entries: [], available: false } });
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    fireEvent.click(screen.getAllByTestId("calendar-day")[1], { clientY: 0 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(toast.error).toHaveBeenCalledWith("Adding to the calendar isn't switched on yet.");
  });

  it("shows hand-added appointments and blocks, and deletes one after a second tap", () => {
    noBookings();
    useProviderCalendarEntries.mockReturnValue({
      data: {
        available: true,
        entries: [
          {
            id: 5,
            kind: "appointment",
            starts_at: "2026-06-16T13:00:00.000Z",
            ends_at: "2026-06-16T14:00:00.000Z",
            client_name: "Ana Pérez",
            client_email: "ana@example.com",
            pet_name: "Toby",
            pet_species: "dog",
          },
          {
            id: 6,
            kind: "block",
            starts_at: "2026-06-17T15:00:00.000Z",
            ends_at: "2026-06-17T16:00:00.000Z",
            title: "Lunch",
          },
        ],
      },
    });
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    expect(within(screen.getByTestId("calendar-block")).getByText("Lunch")).toBeTruthy();
    const entry = screen.getByTestId("calendar-entry");
    expect(within(entry).getByText("10:00–11:00")).toBeTruthy();

    fireEvent.click(entry);
    const dialog = within(screen.getByRole("dialog", { name: "Calendar entry" }));
    expect(dialog.getByText("ana@example.com")).toBeTruthy();
    expect(dialog.getByText("Toby · Dog")).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Delete" }));
    expect(deleteMock).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Tap again to delete" }));
    expect(deleteMock.mock.calls[0][0]).toEqual({ id: 5 });
  });

  it("drag a booking down an hour with the mouse → confirm → reschedule", () => {
    withBooking();
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    const chip = screen.getByTestId("calendar-booking");
    fireEvent.pointerDown(chip, { pointerId: 1, pointerType: "mouse", button: 0, clientX: 10, clientY: 100 });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "mouse", clientX: 10, clientY: 130 });
    expect(screen.getByTestId("calendar-ghost")).toBeTruthy();
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "mouse", clientX: 10, clientY: 154 });
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "mouse", clientX: 10, clientY: 154 });

    const dialog = within(screen.getByRole("dialog", { name: "Confirm the new time" }));
    expect(dialog.getByText(/12:00–12:30/)).toBeTruthy();
    expect(dialog.getByText(/13:00–13:30/)).toBeTruthy();
    expect(dialog.getByText("Jane Doe gets a notification in PawPi.")).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Move" }));
    expect(rescheduleMock.mock.calls[0][0]).toEqual({
      appointmentId: 9,
      start_at: "2026-06-16T16:00:00.000Z",
      end_at: "2026-06-16T16:30:00.000Z",
    });
  });

  it("resizing from the bottom edge changes only the end", () => {
    withBooking();
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    const handle = screen.getByTestId("calendar-booking").querySelector(".cursor-ns-resize");
    fireEvent.pointerDown(handle, { pointerId: 2, pointerType: "mouse", button: 0, clientX: 10, clientY: 100 });
    fireEvent.pointerMove(window, { pointerId: 2, pointerType: "mouse", clientX: 10, clientY: 127 });
    fireEvent.pointerUp(window, { pointerId: 2, pointerType: "mouse", clientX: 10, clientY: 127 });
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(rescheduleMock.mock.calls[0][0]).toMatchObject({
      start_at: "2026-06-16T15:00:00.000Z",
      end_at: "2026-06-16T16:00:00.000Z",
    });
  });

  it("on touch, a quick swipe scrolls; press-and-hold then move drags", () => {
    vi.useFakeTimers();
    try {
      withBooking();
      render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
      const chip = screen.getByTestId("calendar-booking");
      // Swipe right away: no drag.
      fireEvent.pointerDown(chip, { pointerId: 3, pointerType: "touch", clientX: 10, clientY: 100 });
      fireEvent.pointerMove(window, { pointerId: 3, pointerType: "touch", clientX: 10, clientY: 160 });
      act(() => vi.advanceTimersByTime(500));
      fireEvent.pointerUp(window, { pointerId: 3, pointerType: "touch", clientX: 10, clientY: 160 });
      expect(screen.queryByTestId("calendar-ghost")).toBeNull();
      expect(screen.queryByRole("dialog", { name: "Confirm the new time" })).toBeNull();

      // Hold, then move.
      fireEvent.pointerDown(chip, { pointerId: 4, pointerType: "touch", clientX: 10, clientY: 100 });
      act(() => vi.advanceTimersByTime(400));
      fireEvent.pointerMove(window, { pointerId: 4, pointerType: "touch", clientX: 10, clientY: 127 });
      fireEvent.pointerUp(window, { pointerId: 4, pointerType: "touch", clientX: 10, clientY: 127 });
      expect(screen.getByRole("dialog", { name: "Confirm the new time" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a completed booking can't be dragged", () => {
    withBooking({ booking_status: "completed" });
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    const chip = screen.getByTestId("calendar-booking");
    fireEvent.pointerDown(chip, { pointerId: 5, pointerType: "mouse", button: 0, clientX: 10, clientY: 100 });
    fireEvent.pointerMove(window, { pointerId: 5, pointerType: "mouse", clientX: 10, clientY: 200 });
    fireEvent.pointerUp(window, { pointerId: 5, pointerType: "mouse", clientX: 10, clientY: 200 });
    expect(screen.queryByTestId("calendar-ghost")).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Confirm the new time" })).toBeNull();
  });

  it("has the 'connect Google Calendar / Outlook' box under the grid, closed (it was its own sidebar page)", () => {
    render(<ProviderCalendar providerId={100} initialAnchor={ANCHOR} />);
    const toggle = screen.getByRole("button", { name: /Connect Google Calendar or Outlook/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("calendar-feeds")).toHaveAttribute("data-embedded", "true");
  });
});
