import { isWorkableBooking } from "./workableBooking";

const NOW = new Date(2026, 11, 7, 10, 0); // 7 Dec 2026, local

test("only confirmed bookings from today on are workable", () => {
  expect(isWorkableBooking({ booking_status: "confirmed", appointment_date: "2026-12-07" }, NOW)).toBe(true);
  expect(isWorkableBooking({ booking_status: "confirmed", appointment_date: "2026-12-09T00:00:00.000Z" }, NOW)).toBe(true);
  expect(isWorkableBooking({ booking_status: "confirmed", appointment_date: "2026-12-06" }, NOW)).toBe(false);
  for (const s of ["requested", "declined", "cancelled", "completed"]) {
    expect(isWorkableBooking({ booking_status: s, appointment_date: "2026-12-08" }, NOW)).toBe(false);
  }
});

test("a confirmed booking without a date stays listed", () => {
  expect(isWorkableBooking({ booking_status: "confirmed" }, NOW)).toBe(true);
  expect(isWorkableBooking(null, NOW)).toBe(false);
});
