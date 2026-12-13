// calendarFormat — PURE, expo-free calendar mapping/formatting helpers (ticket 2.79).
//
// Extracted from calendarIntegration.js so the recurrence/time/notes logic is unit-
// testable in CI: jest can cover this module without expo-calendar, whose native
// EventKit/Calendar calls can't run headless. calendarIntegration.js imports these and
// stays the only file that touches `expo-calendar`.
//
// IMPORTANT: this module must NOT import `expo-calendar`. expo-calendar's
// `Calendar.Frequency` enum values are plain lowercase strings
// ('daily'|'weekly'|'monthly'|'yearly'), so we mirror them here as RECURRENCE_FREQUENCY
// and the result of getRecurrenceRule is passed straight into createEventAsync's
// `recurrenceRule` field unchanged — byte-identical to the previous inline mapping.

import { ROUTINE_FREQUENCY } from "@/data/routinesData";
import { gt } from "@/utils/generatedCopy";

// "Your pet" placeholder when a caller has no pet name (display text only).
export const yourPetLabel = () => gt("generatedUi.calendar.yourPet", "Your pet");

// Footer line of every PawPi-created calendar event.
const managedByPawPi = () => gt("generatedUi.calendar.managedBy", "Managed by PawPi");

// Mirror of expo-calendar's Calendar.Frequency string values (kept decoupled so this
// module is import-free of the native package).
export const RECURRENCE_FREQUENCY = {
  DAILY: "daily",
  WEEKLY: "weekly",
  MONTHLY: "monthly",
};

// Routine day indexes use Monday = 0 … Sunday = 6 (DAY_CHIP_LABELS / WalkItem / the reminder generator).
// expo-calendar's DayOfTheWeek is Sunday = 1 … Saturday = 7. Passing the app index straight through
// put a Monday walk on Sunday (and 0 is not a valid weekday at all).
const validDays = (days) =>
  (Array.isArray(days) ? days : []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
export const appDayToCalendarWeekday = (day) => ((day + 1) % 7) + 1;
const WEEKDAY_DAYS = [0, 1, 2, 3, 4];
const WEEKEND_DAYS = [5, 6];

// The app-convention days a weekly-shaped schedule repeats on, or null when it is not weekly-shaped.
function weeklyDays(schedule) {
  if (schedule.frequency === ROUTINE_FREQUENCY.WEEKDAYS) return WEEKDAY_DAYS;
  if (schedule.frequency === ROUTINE_FREQUENCY.WEEKENDS) return WEEKEND_DAYS;
  if (
    schedule.frequency === ROUTINE_FREQUENCY.WEEKLY ||
    schedule.frequency === ROUTINE_FREQUENCY.BIWEEKLY ||
    schedule.frequency === ROUTINE_FREQUENCY.CUSTOM
  ) {
    const days = validDays(schedule.days);
    return days.length > 0 ? days : null;
  }
  return null;
}

// Convert a walk/routine schedule to a recurrence-rule object, or null for a one-time
// event: DAILY → daily; WEEKLY / BIWEEKLY / CUSTOM (with selected days, Monday = 0) and
// WEEKDAYS / WEEKENDS → weekly (interval 2 for biweekly) + daysOfTheWeek in expo's
// Sunday = 1 numbering; MONTHLY (with a preferred day) → monthly + daysOfTheMonth;
// anything else → null (one-time).
export function getRecurrenceRule(schedule) {
  if (!schedule) return null;

  if (schedule.frequency === ROUTINE_FREQUENCY.DAILY) {
    return { frequency: RECURRENCE_FREQUENCY.DAILY, interval: 1 };
  }

  const days = weeklyDays(schedule);
  if (days) {
    return {
      frequency: RECURRENCE_FREQUENCY.WEEKLY,
      interval: schedule.frequency === ROUTINE_FREQUENCY.BIWEEKLY ? 2 : 1,
      daysOfTheWeek: days.map((day) => ({ dayOfTheWeek: appDayToCalendarWeekday(day) })),
    };
  }

  if (schedule.frequency === ROUTINE_FREQUENCY.MONTHLY && schedule.preferredDay) {
    return {
      frequency: RECURRENCE_FREQUENCY.MONTHLY,
      interval: 1,
      daysOfTheMonth: [schedule.preferredDay],
    };
  }

  // Default: no recurrence (one-time event).
  return null;
}

// First start of a walk block: today at the walk's time, moved forward to the first of the
// walk's weekdays when it repeats on chosen days (a "Mon/Wed" walk added on a Tuesday must not
// put a block on that Tuesday — calendars show the first event even when its day is not in the rule).
export function walkStartDate(walk, now = new Date()) {
  const start = parseWalkTime(walk.time, now);
  const days = weeklyDays(walk);
  if (!days) return start;
  for (let i = 0; i < 7; i += 1) {
    const appDay = (start.getDay() + 6) % 7;
    if (days.includes(appDay)) return start;
    start.setDate(start.getDate() + 1);
  }
  return start;
}

// Parse an "HH:mm" time string into a Date set to that time on today's date.
export function parseWalkTime(timeString, now = new Date()) {
  const [hours, minutes] = String(timeString || "").split(":").map(Number);
  const date = new Date(now);
  date.setHours(Number.isFinite(hours) ? hours : 9, Number.isFinite(minutes) ? minutes : 0, 0, 0);
  return date;
}

// Human-readable frequency label for a walk/routine (display only).
export function formatFrequency(walk) {
  if (walk.frequency === ROUTINE_FREQUENCY.DAILY) {
    return gt("generatedUi.calendar.freqDaily", "daily");
  }

  if (walk.frequency === ROUTINE_FREQUENCY.WEEKLY && walk.days?.length > 0) {
    // Monday = 0, like every routine day list.
    const dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const dayKeys = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
    const selectedDays = validDays(walk.days)
      .map((d) => gt(`walkItem.days.${dayKeys[d]}`, dayNames[d]))
      .join(", ");
    return gt("generatedUi.calendar.freqEvery", `every ${selectedDays}`, {
      days: selectedDays,
    });
  }

  if (walk.frequency === ROUTINE_FREQUENCY.MONTHLY && walk.preferredDay) {
    return gt(
      "generatedUi.calendar.freqMonthly",
      `monthly on day ${walk.preferredDay}`,
      { day: walk.preferredDay },
    );
  }

  return gt("generatedUi.calendar.freqOnce", "one time");
}

// Build the event "notes" body for a calendar event. `kind` selects the template:
//   "walk" → the fixed walk-block note (privacy-preserving, no pet data).
//   "vet"  → the multi-line vet-appointment summary (pet name + appointment fields).
// Matches the previous inline strings exactly so existing calendar events are unchanged.
export function buildEventNotes(kind, data = {}) {
  if (kind === "walk") {
    return gt("generatedUi.calendar.walkNotes", "Dog walk scheduled in PawPi");
  }

  if (kind === "vet") {
    const petName = data.petName || yourPetLabel();
    let notes = `${gt("generatedUi.calendar.vetTitle", "Vet appointment for {{name}}", { name: petName })}\n\n`;
    if (data.title)
      notes += `${gt("generatedUi.calendar.labelAppointment", "Appointment:")} ${data.title}\n`;
    if (data.reasonForVisit)
      notes += `${gt("generatedUi.calendar.labelReason", "Reason:")} ${data.reasonForVisit}\n`;
    if (data.veterinarian)
      notes += `${gt("generatedUi.calendar.labelVeterinarian", "Veterinarian:")} ${data.veterinarian}\n`;
    if (data.notes)
      notes += `\n${gt("generatedUi.calendar.labelNotes", "Notes:")} ${data.notes}\n`;
    notes += `\n${managedByPawPi()}`;
    return notes;
  }

  return "";
}

// ===== 2.80 surface detail builders (pure) =====
//
// Each turns a surface's data shape (booking / transport trip / telehealth consult /
// event) into the generic event detail { summary, startDate, endDate, location, notes }
// that calendarIntegration.addSurfaceEventToCalendar feeds to the native API. Pure +
// jest-covered; the native Calendar calls stay in calendarIntegration.js.

// Combine a date ("YYYY-MM-DD") + time ("HH:MM" or "HH:MM:SS") into a LOCAL Date.
export function combineDateAndTime(dateStr, timeStr) {
  const [y, m, d] = String(dateStr).slice(0, 10).split("-").map(Number);
  const [hh = 0, mm = 0, ss = 0] = String(timeStr || "00:00").split(":").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, hh, mm, ss, 0);
}

// Resolve { startDate, endDate } from an item that may carry an ISO slot
// (start_at/end_at or starts_at/ends_at) or a date+time pair, defaulting the duration
// when no end is given.
function resolveStartEnd(item, defaultMinutes) {
  const startIso = item.start_at || item.starts_at;
  const endIso = item.end_at || item.ends_at;
  const startDate = startIso
    ? new Date(startIso)
    : combineDateAndTime(item.appointment_date, item.appointment_time);
  const endDate = endIso
    ? new Date(endIso)
    : new Date(startDate.getTime() + defaultMinutes * 60 * 1000);
  return { startDate, endDate };
}

// Generalized service booking (grooming / walking / daycare / sitting). 30-min default.
export function buildBookingCalendarDetails(booking, petName = yourPetLabel()) {
  const { startDate, endDate } = resolveStartEnd(booking, 30);
  const summary =
    booking.title ||
    booking.service_name ||
    gt("generatedUi.calendar.bookingTitle", "Appointment for {{name}}", { name: petName });
  const location = booking.clinic || booking.provider_name || "";
  const parts = [];
  if (booking.reason_for_visit) parts.push(booking.reason_for_visit);
  if (booking.notes) parts.push(booking.notes);
  parts.push(managedByPawPi());
  return { summary, startDate, endDate, location, notes: parts.join("\n") };
}

// Telehealth video consult — no physical location. 30-min default.
export function buildTelehealthCalendarDetails(consult, petName = yourPetLabel()) {
  const { startDate, endDate } = resolveStartEnd(consult, 30);
  const summary =
    consult.title ||
    gt("generatedUi.calendar.telehealthTitle", "Telehealth consult for {{name}}", { name: petName });
  const parts = [
    gt("generatedUi.calendar.telehealthNotes", "Video consult — no physical location."),
  ];
  if (consult.provider_name)
    parts.push(
      `${gt("generatedUi.calendar.labelProvider", "Provider:")} ${consult.provider_name}`,
    );
  parts.push(managedByPawPi());
  return { summary, startDate, endDate, location: "", notes: parts.join("\n") };
}

// Transport / pet-taxi trip — pickup/dropoff as location/notes. 60-min default.
export function buildTransportCalendarDetails(trip) {
  const { startDate, endDate } = resolveStartEnd({ starts_at: trip.scheduled_at }, 60);
  const summary = trip.provider_name
    ? gt("generatedUi.calendar.transportTitleNamed", "Pet transport — {{name}}", {
        name: trip.provider_name,
      })
    : gt("generatedUi.calendar.transportTitle", "Pet transport");
  const location = trip.pickup_address || "";
  const parts = [];
  if (trip.pickup_address)
    parts.push(
      `${gt("generatedUi.calendar.labelPickup", "Pickup:")} ${trip.pickup_address}`,
    );
  if (trip.dropoff_address)
    parts.push(
      `${gt("generatedUi.calendar.labelDropoff", "Dropoff:")} ${trip.dropoff_address}`,
    );
  parts.push(managedByPawPi());
  return { summary, startDate, endDate, location, notes: parts.join("\n") };
}

// Community event / meetup. 60-min default.
// The calendar entry carries the place (name + full address when they differ) and, for a pinned
// event, a maps link so "how to get there" is one tap from the calendar too (iOS build 50).
export function buildEventCalendarDetails(event) {
  const { startDate, endDate } = resolveStartEnd(event, 60);
  const summary = event.title || gt("generatedUi.calendar.eventTitle", "Event");
  const location = eventPlaceLabel(event);
  const parts = [];
  if (event.description) parts.push(event.description);
  const lat = Number(event.lat);
  const lng = Number(event.lng);
  if (event.lat != null && event.lng != null && Number.isFinite(lat) && Number.isFinite(lng)) {
    parts.push(`https://maps.google.com/?q=${lat},${lng}`);
  }
  return { summary, startDate, endDate, location, notes: parts.join("\n") };
}

// "Place name, full address" without saying the same thing twice.
export function eventPlaceLabel(event) {
  const name = String(event?.location_name || "").trim();
  const address = String(event?.address || "").trim();
  if (name && address && name !== address && !address.includes(name)) return `${name}, ${address}`;
  return address || name;
}
