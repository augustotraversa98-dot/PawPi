import { parseDateValue, combineDateTimeToISO } from "@/utils/canonicalDateTime";

// Small date guards for the free-form booking forms (daycare, sitting, transport, the generic
// BookingFormModal date + time flow). Pure functions so they are easy to test in any time zone.

// Nights between two canonical YYYY-MM-DD dates (daycare / boarding stays).
// Counted on the calendar (UTC day numbers), so a DST change or the phone's time zone can never
// turn 3 nights into 2.96 or 3.04. Returns null when either date is missing/invalid, and a
// NEGATIVE number when the end is before the start (the caller blocks that booking).
export function stayNights(startDate, endDate) {
  const start = parseDateValue(startDate);
  const end = parseDateValue(endDate);
  if (!start || !end) return null;
  const dayNumber = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  return dayNumber(end) - dayNumber(start);
}

// True when a local date + time ("YYYY-MM-DD", "HH:MM") is already in the past. The date pickers
// stop at today, but "today 09:00" picked at 15:00 would still send a booking for this morning.
// Unknown / incomplete values are not "past" (the form's own required-field check handles them).
export function isPastDateTime(date, time, now = new Date()) {
  const iso = combineDateTimeToISO(date, time);
  if (!iso) return false;
  return new Date(iso).getTime() < now.getTime();
}
