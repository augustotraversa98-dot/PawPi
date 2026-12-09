// openSlotSearch — pure helpers behind "find businesses with a FREE appointment on <day> near me"
// (GET /api/services/available). No DB, no I/O: the route loads candidate providers, their
// provider_availability windows and their taken/busy ranges, then calls these to work out each
// provider's open slots. Reuses the exact slot generation the booking flow uses
// (utils/availability.js), so a slot shown in search is a slot the booking screen offers.

import { generateSlotsForDate, subtractTaken, weekdayMon0, DEFAULT_TIME_ZONE } from "./availability";

/** Longest date range one search may ask for (inclusive days). */
export const MAX_SEARCH_DAYS = 14;

/** Part-of-day buckets, by the PROVIDER's local wall-clock hour of the slot start. */
export const DAY_PARTS = {
  any: [0, 24],
  morning: [0, 12],
  afternoon: [12, 17],
  evening: [17, 24],
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 'YYYY-MM-DD' + n days → 'YYYY-MM-DD'. */
export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Is `s` a real calendar date 'YYYY-MM-DD'? */
export function isDateStr(s) {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Validate ?date / ?to into an inclusive list of dates. Returns { dates } or { error }.
 * `to` defaults to `date`; the range is capped at MAX_SEARCH_DAYS.
 */
export function resolveDates(date, to) {
  const end = to || date;
  if (!isDateStr(date) || !isDateStr(end)) {
    return { error: "date (and optional to) must be YYYY-MM-DD dates" };
  }
  if (end < date) return { error: "to must be on or after date" };
  const dates = [];
  let cursor = date;
  while (cursor <= end && dates.length < MAX_SEARCH_DAYS) {
    dates.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return { dates };
}

/** The 0=Mon..6=Sun weekdays the dates cover (for the SQL pre-filter on provider_availability). */
export function weekdaysOf(dates) {
  return [...new Set(dates.map((d) => weekdayMon0(new Date(`${d}T00:00:00.000Z`))))].sort();
}

/** Local wall-clock hour (0-23) of an absolute instant in `timeZone`. */
export function localHour(iso, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    hour: "2-digit",
  }).formatToParts(new Date(iso));
  const h = parts.find((p) => p.type === "hour")?.value;
  return Number(h) % 24;
}

/** Normalise ?part to a DAY_PARTS key ('any' for missing/unknown). */
export function resolvePart(part) {
  return Object.prototype.hasOwnProperty.call(DAY_PARTS, part) ? part : "any";
}

/**
 * Open slots for ONE provider over the requested dates.
 *
 * @param {object} args
 * @param {Array} args.windows   that provider's ACTIVE provider_availability rows (any staff/capability
 *                               already filtered by the caller)
 * @param {Array<{start:string,end:string}>} args.busy  every taken/busy range for the provider
 * @param {string[]} args.dates  provider-local calendar dates 'YYYY-MM-DD'
 * @param {string} [args.timeZone]
 * @param {string} [args.part]   DAY_PARTS key
 * @param {Date}   [args.now]    slots starting at or before now are dropped
 * @returns {Array<{start:string,end:string}>} sorted ascending
 */
export function openSlotsForProvider({
  windows,
  busy,
  dates,
  timeZone = DEFAULT_TIME_ZONE,
  part = "any",
  now = new Date(),
}) {
  const [fromH, toH] = DAY_PARTS[resolvePart(part)];
  const nowIso = now.toISOString();
  const out = [];
  for (const d of dates) {
    const open = subtractTaken(generateSlotsForDate(d, windows, timeZone), busy);
    for (const s of open) {
      if (s.start <= nowIso) continue;
      if (fromH !== 0 || toH !== 24) {
        const h = localHour(s.start, timeZone);
        if (h < fromH || h >= toH) continue;
      }
      out.push(s);
    }
  }
  return out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}
