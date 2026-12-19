// Pure helpers about REPEATING local notifications (the daily "come back" nudge is the only one the app schedules today).
// What iOS reports for one: type "calendar", repeats true, dateComponents with only hour and minute (and null noise).
// Android reports type "daily" / "weekly" / ... with hour and minute on the trigger itself.
//
// One-off alarms are deliberately NOT handled here: iOS reports them as `seconds` counted from the moment they were
// set, so two alarms for the same moment never look alike, and two dogs with the same name can have identical
// reminder texts. Only repeating notifications can honestly be called copies of each other.

const REPEATING_TYPES = new Set(["daily", "weekly", "monthly", "yearly"]);
const TIME_PARTS = ["year", "month", "day", "hour", "minute", "second", "weekday", "weekdayOrdinal", "weekOfMonth", "weekOfYear", "quarter"];

/** Does this pending/shown request repeat? */
export function isRepeatingRequest(req) {
  const trigger = req?.trigger;
  if (!trigger || typeof trigger !== "object") return false;
  if (trigger.type === "calendar") return trigger.repeats === true;
  return REPEATING_TYPES.has(trigger.type);
}

/** When a repeating request fires, as a string (calendar / time zone / leap-month noise left out). */
export function repeatingTimeKey(req) {
  const trigger = req?.trigger ?? {};
  const parts = trigger.type === "calendar" ? (trigger.dateComponents ?? {}) : trigger;
  return TIME_PARTS.filter((key) => typeof parts[key] === "number")
    .map((key) => `${key}=${parts[key]}`)
    .join(",");
}

function textKey(req) {
  const title = typeof req?.content?.title === "string" ? req.content.title : "";
  const body = typeof req?.content?.body === "string" ? req.content.body : "";
  return title || body ? JSON.stringify([title, body]) : null;
}

/** Size of the biggest group of repeating requests that say the same thing (0 for none). A number only. */
export function largestSameText(requests) {
  const sizes = new Map();
  let largest = 0;
  for (const req of Array.isArray(requests) ? requests : []) {
    if (!isRepeatingRequest(req)) continue;
    const key = textKey(req);
    if (key == null) continue;
    const size = (sizes.get(key) ?? 0) + 1;
    sizes.set(key, size);
    if (size > largest) largest = size;
  }
  return largest;
}

/**
 * Identifiers to cancel so that only one of every group of identical repeating requests (same title, text and time)
 * stays: `preferId` when it is in the group, else the first one listed.
 */
export function selectRepeatingCopies(requests, { preferId } = {}) {
  const groups = new Map();
  for (const req of Array.isArray(requests) ? requests : []) {
    if (!req || typeof req.identifier !== "string" || !isRepeatingRequest(req)) continue;
    const text = textKey(req);
    if (text == null) continue;
    const key = `${text}|${repeatingTimeKey(req)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(req.identifier);
  }
  const cancel = [];
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    const keep = ids.includes(preferId) ? preferId : ids[0];
    for (const id of ids) if (id !== keep) cancel.push(id);
  }
  return cancel;
}

/**
 * Identifiers to DISMISS among already-DELIVERED repeating notifications (the shape
 * `getPresentedNotificationsAsync` returns: `{ date, request }`) so that only the most recently
 * delivered one of every group of identical text stays — e.g. today's "Rex would love to see you"
 * instead of that same line sitting in the tray for every day it fired this week. Ties (same
 * delivery date) favor `preferId` when it is in the group, else the first one listed.
 */
export function selectExtraShownCopies(shown, { preferId } = {}) {
  const groups = new Map();
  for (const item of Array.isArray(shown) ? shown : []) {
    const req = item?.request;
    if (!req || typeof req.identifier !== "string" || !isRepeatingRequest(req)) continue;
    const text = textKey(req);
    if (text == null) continue;
    if (!groups.has(text)) groups.set(text, []);
    groups.get(text).push({ id: req.identifier, date: item?.date ?? 0 });
  }
  const dismiss = [];
  for (const entries of groups.values()) {
    if (entries.length < 2) continue;
    let keep = entries[0];
    for (const entry of entries) {
      if (entry.date > keep.date) keep = entry;
      else if (entry.date === keep.date && entry.id === preferId) keep = entry;
    }
    for (const entry of entries) if (entry.id !== keep.id) dismiss.push(entry.id);
  }
  return dismiss;
}
