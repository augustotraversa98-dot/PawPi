// An optional "when did it happen" for a health log the owner records after the fact (Quick add: "he vomited yesterday",
// "we walked every morning this week"). Absent → the database's now(), exactly as before.
//
// Accepted: an ISO date-time, not more than 10 minutes in the future (phone clocks drift) and not more than 2 years back.

const FUTURE_SLACK_MS = 10 * 60 * 1000;
const OLDEST_MS = 2 * 366 * 24 * 60 * 60 * 1000;

/** { value: ISO string | null } or { error } for a 400. */
export function readLoggedAt(raw, now = Date.now()) {
  if (raw === undefined || raw === null || raw === "") return { value: null };
  if (typeof raw !== "string" || raw.length > 40) return { error: "loggedAt must be an ISO date-time" };
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms) || !/^\d{4}-\d{2}-\d{2}T/.test(raw)) return { error: "loggedAt must be an ISO date-time" };
  if (ms > now + FUTURE_SLACK_MS) return { error: "loggedAt cannot be in the future" };
  if (ms < now - OLDEST_MS) return { error: "loggedAt is too far in the past" };
  return { value: new Date(ms).toISOString() };
}
