// Contract for the slot picker (Phase 1 — service-duration slots):
//   - the availability query is keyed on the SELECTED service (serviceId), so the server
//     generates slots at that service's duration and switching service refetches;
//   - the returned slots render as chips once a day is chosen.
// useProviderAvailability is mocked (a jest.fn so we can assert its call args); the slot data
// it returns is what the picker renders.

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

const mockUseProviderAvailability = jest.fn();
jest.mock("@/hooks/useProviders", () => ({
  useProviderAvailability: (...args) => mockUseProviderAvailability(...args),
}));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);

import BookingSlotPicker from "./BookingSlotPicker";

const TZ = "America/Argentina/Buenos_Aires";
const pad = (n) => String(n).padStart(2, "0");
// Only Date is faked, pinned to 00:30 local on 15 June 2026: the fixture's 09:00 Buenos Aires slot
// (12:00 UTC) on TODAY is then still ahead, so the past-slot filter never hides it whatever the
// hour the suite runs at.
const PINNED_NOW = new Date(2026, 5, 15, 0, 30, 0);
const DATE_ONLY = {
  now: PINNED_NOW,
  doNotFake: [
    "nextTick", "setImmediate", "clearImmediate", "setInterval", "clearInterval", "setTimeout",
    "clearTimeout", "queueMicrotask", "hrtime", "performance", "requestAnimationFrame",
    "cancelAnimationFrame", "requestIdleCallback", "cancelIdleCallback",
  ],
};
afterEach(() => jest.useRealTimers());
const now = PINNED_NOW;
const TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
// One 1-hour slot today at 09:00 Buenos Aires (= 12:00 UTC) — a service-duration slot.
const SLOT_START = `${TODAY}T12:00:00.000Z`;
const SLOT_END = `${TODAY}T13:00:00.000Z`;

beforeEach(() => {
  jest.useFakeTimers(DATE_ONLY);
  mockUseProviderAvailability.mockReset();
  mockUseProviderAvailability.mockReturnValue({
    data: {
      time_zone: TZ,
      availability: [{ date: TODAY, slots: [{ start: SLOT_START, end: SLOT_END }] }],
    },
    isLoading: false,
  });
});

describe("BookingSlotPicker — service-duration slots", () => {
  it("requests availability keyed on the selected service", () => {
    render(
      <BookingSlotPicker
        providerId={3}
        capability="vet"
        serviceId={7}
        selected={null}
        onSelect={jest.fn()}
        t={(k) => k}
      />,
    );
    expect(mockUseProviderAvailability).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ capability: "vet", serviceId: 7 }),
    );
  });

  it("renders the service-duration slots after a day is chosen", () => {
    const { getByTestId } = render(
      <BookingSlotPicker
        providerId={3}
        capability="vet"
        serviceId={7}
        selected={null}
        onSelect={jest.fn()}
        t={(k) => k}
      />,
    );
    // Progressive disclosure: tap the available day, then its slot chip renders.
    fireEvent.press(getByTestId(`booking-day-${TODAY}`));
    expect(getByTestId(`booking-slot-${SLOT_START}`)).toBeTruthy();
  });
});

// R4-4-05: a failed availability read shows an error + Retry, never "No available times".
describe("BookingSlotPicker — load error", () => {
  it("shows Retry (not the no-slots empty state) and refetches", () => {
    const refetch = jest.fn();
    mockUseProviderAvailability.mockReturnValue({ data: undefined, isLoading: false, isError: true, refetch });
    const { getByTestId, queryByTestId } = render(
      <BookingSlotPicker providerId={3} capability="vet" selected={null} onSelect={jest.fn()} t={(k) => k} />,
    );
    expect(queryByTestId("booking-no-slots")).toBeNull();
    expect(getByTestId("booking-slots-error")).toBeTruthy();
    fireEvent.press(getByTestId("booking-slots-error-retry"));
    expect(refetch).toHaveBeenCalled();
  });
});

// Tats, 11 Dec: the calendar offered Tuesday 1 and 8 Dec on the 11th. Past days and times that
// already started are never selectable, even if a (cached/older) response still lists them.
describe("BookingSlotPicker — no past days or times", () => {
  const renderPicker = () =>
    render(
      <BookingSlotPicker
        providerId={3}
        capability="vet"
        serviceId={7}
        selected={null}
        onSelect={jest.fn()}
        t={(k) => k}
      />,
    );

  it("greys out past days, hides started slots today, keeps later ones", () => {
    // 15 June 2026, 12:10 in Buenos Aires (15:10 UTC).
    jest.setSystemTime(new Date("2026-06-15T15:10:00.000Z"));
    mockUseProviderAvailability.mockReturnValue({
      data: {
        time_zone: TZ,
        availability: [
          { date: "2026-06-09", slots: [{ start: "2026-06-09T12:00:00.000Z", end: "2026-06-09T13:00:00.000Z" }] },
          {
            date: "2026-06-15",
            slots: [
              { start: "2026-06-15T12:00:00.000Z", end: "2026-06-15T13:00:00.000Z" }, // 09:00 BA, gone
              { start: "2026-06-15T17:00:00.000Z", end: "2026-06-15T18:00:00.000Z" }, // 14:00 BA, ahead
            ],
          },
          { date: "2026-06-16", slots: [{ start: "2026-06-16T12:00:00.000Z", end: "2026-06-16T13:00:00.000Z" }] },
        ],
      },
      isLoading: false,
    });
    const view = renderPicker();
    expect(view.getByTestId("booking-day-2026-06-09").props.accessibilityState.disabled).toBe(true);
    expect(view.getByTestId("booking-day-2026-06-15").props.accessibilityState.disabled).toBe(false);
    expect(view.getByTestId("booking-day-2026-06-16").props.accessibilityState.disabled).toBe(false);
    fireEvent.press(view.getByTestId("booking-day-2026-06-15"));
    expect(view.queryByTestId("booking-slot-2026-06-15T12:00:00.000Z")).toBeNull();
    expect(view.getByTestId("booking-slot-2026-06-15T17:00:00.000Z")).toBeTruthy();
  });

  it("a day whose every slot already started is greyed out", () => {
    jest.setSystemTime(new Date("2026-06-15T15:10:00.000Z"));
    mockUseProviderAvailability.mockReturnValue({
      data: {
        time_zone: TZ,
        availability: [
          { date: "2026-06-15", slots: [{ start: "2026-06-15T12:00:00.000Z", end: "2026-06-15T13:00:00.000Z" }] },
        ],
      },
      isLoading: false,
    });
    const view = renderPicker();
    expect(view.getByTestId("booking-day-2026-06-15").props.accessibilityState.disabled).toBe(true);
  });

  it("cannot browse back before the current month", () => {
    const view = renderPicker();
    expect(view.getByTestId("booking-month-prev").props.accessibilityState.disabled).toBe(true);
    fireEvent.press(view.getByTestId("booking-month-next"));
    expect(view.getByTestId("booking-month-prev").props.accessibilityState.disabled).toBe(false);
  });
});
