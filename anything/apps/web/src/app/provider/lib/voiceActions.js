// voiceActions — pure helpers for "Do it by voice": turn a proposed action (from POST .../voice/actions) into what the
// panel's existing routes take, and find the appointment / shared pet / service the speaker named. The server never sees
// the client list: names are matched here, against what this panel already loads for this business.

import { zonedMinutes, zonedToIso } from "./calendar";

export const DEFAULT_APPOINTMENT_MIN = 30;

// "Luna", "luna ", "Lúna" → "luna". Accents and case never decide a match.
export function foldName(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

// A spoken name matches a stored one when either holds the other as whole words ("Toby" ~ "Toby Pérez").
export function namesMatch(said, stored) {
  const a = foldName(said);
  const b = foldName(stored);
  if (!a || !b) return false;
  if (a === b) return true;
  const words = (s) => ` ${s} `;
  return words(b).includes(words(a)) || words(a).includes(words(b));
}

// "HH:MM" → minutes since midnight.
export function hhmmToMinutes(value) {
  const m = typeof value === "string" && value.match(/^(\d{2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** The business's own day today, 'YYYY-MM-DD', in its zone (browser zone when unknown). */
export function todayInZone(timeZone, now = new Date()) {
  return zonedMinutes(now, timeZone)?.date ?? now.toISOString().slice(0, 10);
}

/** { date, start 'HH:MM', minutes } → { starts_at, ends_at } ISO instants in the business's zone. */
export function rangeFor(date, start, durationMin, timeZone) {
  const from = hhmmToMinutes(start);
  if (!date || from === null) return null;
  const length = Number.isInteger(durationMin) && durationMin > 0 ? durationMin : DEFAULT_APPOINTMENT_MIN;
  return { starts_at: zonedToIso(date, from, timeZone), ends_at: zonedToIso(date, from + length, timeZone) };
}

/** A whole-day block when no times were said, else the said range. */
export function blockRange(action, timeZone) {
  if (action.start && action.end) {
    const from = hhmmToMinutes(action.start);
    const to = hhmmToMinutes(action.end);
    if (from !== null && to !== null && to > from) {
      return { starts_at: zonedToIso(action.date, from, timeZone), ends_at: zonedToIso(action.date, to, timeZone) };
    }
  }
  return { starts_at: zonedToIso(action.date, 0, timeZone), ends_at: zonedToIso(action.date, 1440, timeZone) };
}

const LIVE_BOOKING = new Set(["requested", "confirmed"]);

/**
 * The appointments a move_appointment could mean: PawPi bookings still requested/confirmed, and appointments added by
 * hand, whose pet or client matches what was said, narrowed by the day/time it is on now when that was said. Soonest
 * first. Each item: { source: 'booking'|'entry', id, pet_name, client_name, starts_at, ends_at }.
 */
export function findAppointments(action, { bookings = [], entries = [], timeZone, now = new Date() } = {}) {
  const items = [
    ...bookings
      .filter((b) => LIVE_BOOKING.has(b.booking_status))
      .map((b) => ({ source: "booking", id: b.id, pet_name: b.pet_name, client_name: b.owner_name, starts_at: b.start_at, ends_at: b.end_at })),
    ...entries
      .filter((e) => e.kind === "appointment")
      .map((e) => ({ source: "entry", id: e.id, pet_name: e.pet_name, client_name: e.client_name, starts_at: e.starts_at, ends_at: e.ends_at })),
  ];
  const fromMinutes = hhmmToMinutes(action.from_start);
  return items
    .filter((it) => {
      const byPet = action.pet_name ? namesMatch(action.pet_name, it.pet_name) : null;
      const byClient = action.client_name ? namesMatch(action.client_name, it.client_name) : null;
      // Every name that was said must fit (a pet named and a client named → both).
      if (byPet === false || byClient === false) return false;
      if (byPet === null && byClient === null) return false;
      const z = zonedMinutes(it.starts_at, timeZone);
      if (!z) return false;
      if (action.from_date && z.date !== action.from_date) return false;
      if (fromMinutes !== null && z.minutes !== fromMinutes) return false;
      // Without a day said, only what is still ahead.
      if (!action.from_date && new Date(it.ends_at ?? it.starts_at) < now) return false;
      return true;
    })
    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
}

/** The minutes an appointment lasts (30 when unknown). */
export function lengthOf(item) {
  const ms = new Date(item?.ends_at) - new Date(item?.starts_at);
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms / 60000) : DEFAULT_APPOINTMENT_MIN;
}

/** Shared pets ({ pet_id, pet_name }) whose name matches. */
export function findSharedPets(petName, sharedPets = []) {
  return sharedPets.filter((p) => namesMatch(petName, p.pet_name));
}

/** The one active service whose name matches what was said, else null. */
export function findService(serviceName, services = []) {
  if (!serviceName) return null;
  const live = services.filter((s) => s.active !== false);
  const exact = live.filter((s) => foldName(s.name) === foldName(serviceName));
  if (exact.length === 1) return exact[0];
  const loose = live.filter((s) => namesMatch(serviceName, s.name));
  return loose.length === 1 ? loose[0] : null;
}
