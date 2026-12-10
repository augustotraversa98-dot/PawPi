// Behaviour patterns (migration 0194, docs/insights-data-foundation.md "Behaviour patterns").
//
// One call adds to an ANONYMOUS daily counter: what kind of thing happened (surface + action), about what (category), how
// (voice / text / tap), how it went (outcome), roughly when (part of day) and on which platform. Never an id, a pet, a
// text, a transcript, a place or a device. The database decides who is counted: only a signed-in owner who contributes to
// anonymous insights (0182, on by default, opt-out in Settings), never a demo or testing account. Everyone keeps every
// feature, voice included, whatever their choice.
//
// Best-effort: never throws, never retries, runs in a SAVEPOINT so a failure cannot break the request it rides on, and does
// nothing until 0194 is applied.

import sql from "@/app/api/utils/sql";
import { withSavepoint } from "@/app/api/utils/requestContext";
import { emitBehaviour } from "@/lib/telemetry/behaviourMetrics";

const UNDEFINED_TABLE = "42P01";
const UNDEFINED_FUNCTION = "42883";
const KEY = /^[a-z][a-z_]{1,39}$/;
const INPUTS = new Set(["voice", "text", "tap"]);
const PLATFORMS = new Set(["ios", "android", "web"]);

/** "voice" | "text" | "tap" | null from whatever the client sent. */
export const readInput = (v) => (typeof v === "string" && INPUTS.has(v) ? v : null);
/** "ios" | "android" | "web" | null. */
export const readPlatform = (v) => (typeof v === "string" && PLATFORMS.has(v) ? v : null);

/** The local hour (0-23) in an IANA time zone, or null. Only the hour is kept, as a part of day, in the database. */
export function localHour(timeZone, now = new Date()) {
  if (typeof timeZone !== "string" || !timeZone || timeZone.length > 64) return null;
  try {
    const h = Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now));
    return Number.isInteger(h) && h >= 0 && h <= 23 ? h : null;
  } catch {
    return null;
  }
}

/** A client-sent hour (0-23) or null. */
export function readHour(v) {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return Number.isInteger(n) && n >= 0 && n <= 23 ? n : null;
}

/** Search result count -> the bucket the counters keep. */
export function resultBucket(n) {
  const c = Number.isInteger(n) && n > 0 ? n : 0;
  if (c === 0) return "r0";
  if (c <= 2) return "r1_2";
  if (c <= 9) return "r3_9";
  return "r10_plus";
}

/**
 * What a Quick add item is about, as a counter category: the log kind for a health log (food, walk, poo…), the routine kind
 * for a routine (feeding, walk, medication), the care type for a reminder, otherwise the item type (vaccination, weight…).
 */
export function quickAddCategory(item) {
  const type = typeof item?.type === "string" ? item.type : "";
  const f = item?.fields && typeof item.fields === "object" ? item.fields : {};
  const kind =
    type === "health_log" ? f.log_kind : type === "routine" ? f.routine_kind : type === "reminder" ? f.care_type : null;
  const pick = typeof kind === "string" && KEY.test(kind) ? kind : type;
  return KEY.test(pick) ? pick : "other";
}

/** { category: count } from a list of categories. */
export function countBy(categories) {
  const out = {};
  for (const c of categories) out[c] = (out[c] ?? 0) + 1;
  return out;
}

/**
 * Add to today's counter. Must run inside a request transaction (withRequestContext) so the database knows who is calling.
 * @returns {Promise<boolean>} whether it was counted
 */
export async function recordBehaviour({
  surface,
  action,
  category = null,
  input = null,
  outcome = "ok",
  hour = null,
  platform = null,
  count = 1,
} = {}) {
  if (typeof surface !== "string" || typeof action !== "string") return false;
  const cat = typeof category === "string" && KEY.test(category) ? category : null;
  const n = Number.isInteger(count) && count > 0 ? Math.min(count, 50) : 1;
  try {
    const rows = await withSavepoint(
      () => sql`
        SELECT app_record_behaviour(${surface}, ${action}, ${cat}, ${readInput(input)}, ${outcome},
                                    ${readHour(hour)}::integer, ${readPlatform(platform)}, ${n}::integer) AS ok
      `,
    );
    const counted = rows?.[0]?.ok === true;
    // Grafana gets the same event only once the database counted it: one source, same opt-out (behaviourMetrics.js).
    if (counted) emitBehaviour({ surface, action, category: cat, input: readInput(input), outcome, platform: readPlatform(platform), count: n });
    return counted;
  } catch (e) {
    if (e?.code !== UNDEFINED_FUNCTION && e?.code !== UNDEFINED_TABLE) {
      console.error("[behaviour] not counted:", e?.code ?? "error");
    }
    return false;
  }
}

/** Several categories of the same surface/action at once (one call per category). */
export async function recordBehaviourCounts(counts, base) {
  for (const [category, count] of Object.entries(counts)) {
    await recordBehaviour({ ...base, category, count });
  }
}
