import { stayNights, isPastDateTime } from "./bookingDates";

// Runs in the main suite's pinned zone (Europe/Rome, UTC+1/+2 with DST); the
// .test.tz-negative.js twin runs the same cases in a UTC-negative zone.

describe("stayNights", () => {
  test("counts calendar nights", () => {
    expect(stayNights("2026-07-01", "2026-07-04")).toBe(3);
    expect(stayNights("2026-07-01", "2026-07-01")).toBe(0); // same-day daycare
  });
  test("is not thrown off by a DST change inside the stay", () => {
    // Europe/Rome leaves summer time on 2026-10-25 (that day is 25 h long).
    expect(stayNights("2026-10-24", "2026-10-26")).toBe(2);
    // ...and enters it on 2026-03-29 (23 h).
    expect(stayNights("2026-03-28", "2026-03-30")).toBe(2);
  });
  test("handles a leap day and a year change", () => {
    expect(stayNights("2028-02-28", "2028-03-01")).toBe(2);
    expect(stayNights("2026-12-30", "2027-01-02")).toBe(3);
  });
  test("an end before the start is negative (the form blocks it)", () => {
    expect(stayNights("2026-07-04", "2026-07-01")).toBe(-3);
  });
  test("missing or invalid dates give null", () => {
    expect(stayNights("", "2026-07-01")).toBeNull();
    expect(stayNights("2026-07-01", null)).toBeNull();
    expect(stayNights("not a date", "2026-07-01")).toBeNull();
  });
});

describe("isPastDateTime", () => {
  const now = new Date(2026, 6, 1, 15, 0); // 1 Jul 2026 15:00 local
  test("earlier today is past, later today is not", () => {
    expect(isPastDateTime("2026-07-01", "09:00", now)).toBe(true);
    expect(isPastDateTime("2026-07-01", "15:30", now)).toBe(false);
  });
  test("other days", () => {
    expect(isPastDateTime("2026-06-30", "23:59", now)).toBe(true);
    expect(isPastDateTime("2026-07-02", "00:00", now)).toBe(false);
  });
  test("incomplete values are not treated as past", () => {
    expect(isPastDateTime("", "09:00", now)).toBe(false);
    expect(isPastDateTime("2026-07-01", "", now)).toBe(false);
    expect(isPastDateTime("2026-07-01", "25:99", now)).toBe(false);
  });
});
