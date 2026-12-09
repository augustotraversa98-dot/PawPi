import { describe, it, expect } from "vitest";
import {
  resolveDates,
  weekdaysOf,
  localHour,
  resolvePart,
  openSlotsForProvider,
  MAX_SEARCH_DAYS,
} from "./openSlotSearch";

const BA = "America/Argentina/Buenos_Aires"; // UTC-3, no DST
// 2026-12-12 is a Saturday → weekday 5 (0=Mon).
const SAT_WINDOW = { weekday: 5, start_time: "09:00", end_time: "12:00", slot_minutes: 60 };
const EARLY = new Date("2026-12-01T00:00:00Z");

describe("resolveDates", () => {
  it("a single day", () => {
    expect(resolveDates("2026-12-12")).toEqual({ dates: ["2026-12-12"] });
  });
  it("an inclusive range", () => {
    expect(resolveDates("2026-12-12", "2026-12-13").dates).toEqual(["2026-12-12", "2026-12-13"]);
  });
  it("caps the range", () => {
    expect(resolveDates("2026-12-01", "2027-03-01").dates).toHaveLength(MAX_SEARCH_DAYS);
  });
  it("rejects bad input", () => {
    expect(resolveDates(null).error).toBeTruthy();
    expect(resolveDates("2026-02-30").error).toBeTruthy();
    expect(resolveDates("2026-12-12", "2026-12-11").error).toBeTruthy();
  });
});

describe("weekdaysOf / localHour / resolvePart", () => {
  it("maps dates to Mon=0 weekdays, de-duplicated", () => {
    expect(weekdaysOf(["2026-12-12", "2026-12-13", "2026-12-19"])).toEqual([5, 6]);
  });
  it("reads the provider-local hour", () => {
    expect(localHour("2026-12-12T12:00:00.000Z", BA)).toBe(9);
  });
  it("unknown part → any", () => {
    expect(resolvePart("brunch")).toBe("any");
    expect(resolvePart("morning")).toBe("morning");
  });
});

describe("openSlotsForProvider", () => {
  it("generates the window's slots in the provider's zone", () => {
    const slots = openSlotsForProvider({ windows: [SAT_WINDOW], busy: [], dates: ["2026-12-12"], timeZone: BA, now: EARLY });
    expect(slots.map((s) => s.start)).toEqual([
      "2026-12-12T12:00:00.000Z",
      "2026-12-12T13:00:00.000Z",
      "2026-12-12T14:00:00.000Z",
    ]);
  });

  it("subtracts busy ranges (bookings, calendar blocks)", () => {
    const slots = openSlotsForProvider({
      windows: [SAT_WINDOW],
      busy: [{ start: "2026-12-12T13:00:00.000Z", end: "2026-12-12T13:01:00.000Z" }],
      dates: ["2026-12-12"],
      timeZone: BA,
      now: EARLY,
    });
    expect(slots.map((s) => s.start)).not.toContain("2026-12-12T13:00:00.000Z");
    expect(slots).toHaveLength(2);
  });

  it("drops slots already in the past", () => {
    const slots = openSlotsForProvider({
      windows: [SAT_WINDOW],
      busy: [],
      dates: ["2026-12-12"],
      timeZone: BA,
      now: new Date("2026-12-12T13:30:00.000Z"),
    });
    expect(slots.map((s) => s.start)).toEqual(["2026-12-12T14:00:00.000Z"]);
  });

  it("filters by part of day (provider-local hour)", () => {
    const allDay = { weekday: 5, start_time: "09:00", end_time: "20:00", slot_minutes: 60 };
    const args = { windows: [allDay], busy: [], dates: ["2026-12-12"], timeZone: BA, now: EARLY };
    const hours = (part) => openSlotsForProvider({ ...args, part }).map((s) => localHour(s.start, BA));
    expect(hours("morning")).toEqual([9, 10, 11]);
    expect(hours("afternoon")).toEqual([12, 13, 14, 15, 16]);
    expect(hours("evening")).toEqual([17, 18, 19]);
  });

  it("no window that day → no slots", () => {
    expect(
      openSlotsForProvider({ windows: [SAT_WINDOW], busy: [], dates: ["2026-12-13"], timeZone: BA, now: EARLY }),
    ).toEqual([]);
  });
});
