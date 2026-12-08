// Pure date/grid helpers for the provider bookings calendar (ticket 2.24). No React,
// no network — kept in a leaf module so the grid math is unit-testable on its own.
// Week starts MONDAY (app-wide convention, Mon=0; see the mobile DayChips).
import { WEEKDAYS, weekdayName } from "./hours";

const DAY = 24 * 60 * 60 * 1000;

// Local YYYY-MM-DD for a Date (the day-column key). Local, not UTC, so a booking
// shows on the calendar day the provider sees it in their own timezone.
export function ymd(date) {
  const d = new Date(date);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function addDays(date, n) {
  return new Date(new Date(date).getTime() + n * DAY);
}

// Monday 00:00 local of the week containing `date`.
export function startOfWeek(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const mondayIndex = (d.getDay() + 6) % 7; // Sun=6 … Mon=0
  return addDays(d, -mondayIndex);
}

export function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

// The ordered Date columns for a view ('week' → 7 days from Monday; 'day' → 1).
export function viewDays(view, anchor) {
  if (view === "day") return [startOfDay(anchor)];
  const ws = startOfWeek(anchor);
  return Array.from({ length: 7 }, (_, i) => addDays(ws, i));
}

// The [from, to) start_at window (ISO strings) the calendar query should pull for a
// view — exactly the visible columns, so the grid never over-fetches.
export function rangeForView(view, anchor) {
  const days = viewDays(view, anchor);
  const from = days[0];
  const to = addDays(days[days.length - 1], 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

// ── Proportional (duration-sized) layout (Phase 3) ─────────────────────────────
// A booking is positioned by its wall-clock START and sized by its real DURATION,
// computed in the PROVIDER's IANA zone (DST-safe via Intl) — a Google-Calendar-style
// grid where a 1h booking is twice the height of a 30-min one. Pixel scale:
export const HOUR_PX = 54; // rendered height of one hour
export const PX_PER_MIN = HOUR_PX / 60; // 0.9 px/min
export const MIN_BLOCK_PX = 22; // floor so a sub-slot booking stays tappable
export const DEFAULT_START_HOUR = 7;
export const DEFAULT_END_HOUR = 20;

// Wall-clock { date:'YYYY-MM-DD', minutes:sinceMidnight } of an absolute instant IN
// `timeZone` (DST-safe). null for an unparseable instant. Omitted/invalid zone → local.
export function zonedMinutes(instant, timeZone) {
  const d = new Date(instant);
  if (Number.isNaN(d.getTime())) return null;
  const opts = {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  };
  let dtf;
  try {
    dtf = new Intl.DateTimeFormat("en-CA", timeZone ? { timeZone, ...opts } : opts);
  } catch {
    dtf = new Intl.DateTimeFormat("en-CA", opts); // invalid zone → local
  }
  const p = {};
  for (const part of dtf.formatToParts(d)) {
    if (part.type !== "literal") p[part.type] = part.value;
  }
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
}

// A booking's real duration in minutes (absolute elapsed start_at→end_at, so a DST
// shift never distorts it). Missing/invalid end → a 30-min default.
export function durationMinutes(booking) {
  const s = booking?.start_at ? new Date(booking.start_at).getTime() : NaN;
  const e = booking?.end_at ? new Date(booking.end_at).getTime() : NaN;
  if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) return (e - s) / 60000;
  return 30;
}

// The visible hour band [startHour, endHour): business hours 7..20 by default, widened
// (in the provider zone) so no booking is ever off-grid.
export function gridHours(bookings, timeZone) {
  let lo = DEFAULT_START_HOUR * 60;
  let hi = DEFAULT_END_HOUR * 60;
  for (const b of bookings ?? []) {
    const z = zonedMinutes(b?.start_at, timeZone);
    if (!z) continue;
    const startMin = z.minutes;
    const endMin = startMin + durationMinutes(b);
    if (startMin < lo) lo = startMin;
    if (endMin > hi) hi = endMin;
  }
  return {
    startHour: Math.max(0, Math.floor(lo / 60)),
    endHour: Math.min(24, Math.ceil(hi / 60)),
  };
}

const pad2 = (n) => String(n).padStart(2, "0");
function hhmm(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
}

// Lay out ONE day's bookings as absolutely-positioned blocks: top from the wall-clock
// start (minus the grid start), height from the duration, and side-by-side equal-width
// lanes for any group that overlaps in time. Simple greedy first-fit column packing —
// good enough for v1; it does not specially compact deeply-nested overlaps.
// `gridStartMin` = startHour * 60.
export function layoutDay(bookings, gridStartMin, timeZone) {
  const items = [];
  for (const b of bookings ?? []) {
    const z = zonedMinutes(b?.start_at, timeZone);
    if (!z) continue;
    const durationMin = durationMinutes(b);
    const startMin = z.minutes;
    const endMin = startMin + durationMin;
    items.push({
      booking: b,
      startMin,
      endMin,
      durationMin,
      top: (startMin - gridStartMin) * PX_PER_MIN,
      height: Math.max(MIN_BLOCK_PX, durationMin * PX_PER_MIN),
      timeLabel: `${hhmm(startMin)}–${hhmm(endMin)}`,
      lane: 0,
      laneCount: 1,
    });
  }
  items.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);

  // Cluster into maximal overlap groups; within a cluster first-fit each block into the
  // earliest free lane, and share the lane count so the group tiles as equal columns.
  let cluster = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    const laneEnds = [];
    for (const it of cluster) {
      let lane = laneEnds.findIndex((end) => it.startMin >= end);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(it.endMin);
      } else {
        laneEnds[lane] = it.endMin;
      }
      it.lane = lane;
    }
    for (const it of cluster) it.laneCount = laneEnds.length;
    cluster = [];
    clusterEnd = -Infinity;
  };
  for (const it of items) {
    if (cluster.length && it.startMin >= clusterEnd) flush();
    cluster.push(it);
    if (it.endMin > clusterEnd) clusterEnd = it.endMin;
  }
  flush();
  return items;
}

// The time-axis label of an hour: "7 AM" (es: "07:00", 24 h clock).
export function hourLabel(h, lang = "en") {
  if (lang === "es") return `${pad2(h)}:00`;
  // i18n-ok: English 12 h clock only; Spanish returns above
  const ampm = h < 12 ? "AM" : "PM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12} ${ampm}`;
}

// Short column header e.g. "Mon 16" (es: "Lun 16"). index is the day's position from Monday.
export function dayHeader(date, lang = "en") {
  const d = new Date(date);
  const idx = (d.getDay() + 6) % 7;
  return `${weekdayName(WEEKDAYS[idx].key, lang)} ${d.getDate()}`;
}

// ── Editing (quick-add, drag to move / resize) ─────────────────────────────────
export const SNAP_MIN = 15; // drag / resize granularity
export const DEFAULT_ENTRY_MIN = 30; // a new appointment or block from a tap

export { hhmm };

// "HH:MM" → minutes since midnight (null when malformed).
export function parseHhmm(value) {
  const m = typeof value === "string" && value.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

function offsetMs(timeZone, instant) {
  const z = zonedMinutes(instant, timeZone);
  const [y, mo, d] = z.date.split("-").map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, Math.floor(z.minutes / 60), z.minutes % 60);
  const floored = Math.floor(instant.getTime() / 60000) * 60000;
  return asUtc - floored;
}

// 'YYYY-MM-DD' + minutes since midnight as WALL-CLOCK time in `timeZone` → the absolute ISO instant.
// Same two-pass correction as the server's composeIso (api/utils/availability.js), so a time picked on
// the grid means exactly what the booking flow means by it, across DST too. minutes may be ≥ 1440
// (rolls into the next day).
export function zonedToIso(dateStr, minutes, timeZone) {
  const [y, mo, d] = String(dateStr).split("-").map(Number);
  const guess = new Date(Date.UTC(y, mo - 1, d, 0, 0) + minutes * 60000);
  const pass1 = new Date(guess.getTime() - offsetMs(timeZone, guess));
  return new Date(guess.getTime() - offsetMs(timeZone, pass1)).toISOString();
}

// Round minutes to the nearest step (default SNAP_MIN).
export function snapMinutes(minutes, step = SNAP_MIN) {
  return Math.round(minutes / step) * step;
}

// The grid minute (provider wall-clock) at a y offset inside a day column, floored to `step`.
export function minutesAtY(y, gridStartMin, step = 30) {
  return gridStartMin + Math.floor(y / PX_PER_MIN / step) * step;
}

// A hand-added entry (provider_calendar_entries) shaped like a booking so the grid lays both out the
// same way. A multi-day entry (a day-off block) is split into one piece per provider-zone day.
export function entryPieces(entry, timeZone) {
  const start = new Date(entry.starts_at);
  const end = new Date(entry.ends_at);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return [];
  const pieces = [];
  let cursor = start;
  for (let guard = 0; guard < 40 && cursor < end; guard += 1) {
    const z = zonedMinutes(cursor, timeZone);
    const nextMidnight = new Date(zonedToIso(z.date, 1440, timeZone));
    const pieceEnd = nextMidnight < end ? nextMidnight : end;
    pieces.push({
      ...entry,
      _entry: true,
      _key: `entry-${entry.id}-${z.date}`,
      start_at: cursor.toISOString(),
      end_at: pieceEnd.toISOString(),
      _clippedStart: cursor > start,
      _clippedEnd: pieceEnd < end,
    });
    cursor = pieceEnd;
  }
  return pieces;
}
