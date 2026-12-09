import { toCanonicalDate } from "@/utils/canonicalDateTime";

// A staff booking a walker / sitter can still act on: confirmed, and not on a past day.
// (Requested ones are answered on Bookings first; declined / cancelled / completed are done.)
// A booking with no date stays listed (nothing proves it is over).
export function isWorkableBooking(b, now = new Date()) {
  if (!b || b.booking_status !== "confirmed") return false;
  if (typeof b.appointment_date !== "string" || b.appointment_date.length < 10) return true;
  // A DATE arrives as "YYYY-MM-DD" or "YYYY-MM-DDT00:00:00.000Z": compare the day part only.
  return b.appointment_date.slice(0, 10) >= toCanonicalDate(now);
}
