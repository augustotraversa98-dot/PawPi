// Anonymized insights (migration 0182, docs/insights-data-foundation.md).
//
// Contribution is ON by default: no consent row = contributing. The owner can turn it off (and on again) in Settings;
// every change appends a row to insights_consents (latest wins). PawPi does not sell data; only k-anonymous aggregates
// (>= 10 owners / 10 searches per cell) are ever built from it, by app_refresh_insights.

import sql from "@/app/api/utils/sql";

/** Bump when the Settings / privacy-policy wording of this choice changes (YYYY-MM-DD, CHECKed in SQL). */
export const INSIGHTS_CONSENT_VERSION = "2026-12-09";
export const INSIGHTS_CONSENT_SOURCES = ["settings", "prompt", "smart_entry", "onboarding"];

const UNDEFINED_TABLE = "42P01";
const UNDEFINED_FUNCTION = "42883";
export const isMissingInsightsSchema = (e) => e?.code === UNDEFINED_TABLE || e?.code === UNDEFINED_FUNCTION;

/** The owner's current choice. On by default; `true` too while 0182 is not applied (nothing is aggregated then anyway). */
export async function readInsightsContribution(ownerUserId) {
  try {
    const rows = await sql`
      SELECT opted_in FROM insights_consents
      WHERE owner_user_id = ${ownerUserId}
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    `;
    return rows.length ? rows[0].opted_in === true : true;
  } catch (e) {
    if (isMissingInsightsSchema(e)) return true;
    throw e;
  }
}

/** Appends the owner's choice. Throws on a DB error (the caller answers 5xx and the switch flips back). */
export async function recordInsightsContribution(ownerUserId, contributing, source) {
  await sql`
    INSERT INTO insights_consents (owner_user_id, opted_in, consent_version, source)
    VALUES (${ownerUserId}, ${contributing}, ${INSIGHTS_CONSENT_VERSION}, ${source})
  `;
}

const DEMAND_PARTS = new Set(["morning", "afternoon", "evening", "any"]);
const DEMAND_PLATFORMS = new Set(["ios", "android", "web"]);

/**
 * One anonymous demand signal per discovery search (for the search screens). Best-effort: it never throws and never
 * slows the search down with a retry. Pass only coarse fields: a category key, a neighbourhood / city label (never an
 * address or coordinates), the wanted date / part of day, short filter keys, the result count and the platform.
 * NEVER the search text or anything about the person.
 */
export async function recordDemandSignal({ category, area = null, wantedDate = null, wantedPart = null, filters = [], resultCount = 0, platform = null } = {}) {
  if (typeof category !== "string" || !/^[a-z][a-z_]{1,39}$/.test(category.trim().toLowerCase())) return false;
  const date = typeof wantedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(wantedDate) ? wantedDate : null;
  const part = DEMAND_PARTS.has(wantedPart) ? wantedPart : null;
  const plat = DEMAND_PLATFORMS.has(platform) ? platform : null;
  const keys = Array.isArray(filters) ? filters.filter((f) => typeof f === "string").slice(0, 8) : [];
  const count = Number.isInteger(resultCount) && resultCount >= 0 ? resultCount : 0;
  try {
    const rows = await sql`
      SELECT app_record_demand_signal(${category}, ${typeof area === "string" ? area : null}, ${date}::date, ${part},
                                      ${keys}::text[], ${count}, ${plat}) AS ok
    `;
    return rows[0]?.ok === true;
  } catch (e) {
    if (!isMissingInsightsSchema(e)) console.error("[insights] demand signal not recorded:", e?.code ?? e?.message);
    return false;
  }
}

// Cron: the current and the previous month (late logs land in last month), or one requested "YYYY-MM" (backfill).
const monthStart = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;

export function monthsToRefresh(now = new Date(), requested = null) {
  if (typeof requested === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(requested)) return [`${requested}-01`];
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return [monthStart(prev), monthStart(now)];
}

/**
 * Owner decision 2026-12-09: voice in Quick add is available while the owner contributes to anonymous insights; after an
 * opt-out, typing and manual logs stay. Server switch INSIGHTS_VOICE_REQUIRES_SHARING ("0" / "false" turns the link off
 * instantly, for example if App Review objects under guideline 5.1.1(iv)). On when unset.
 */
export function voiceRequiresSharing() {
  const v = String(process.env.INSIGHTS_VOICE_REQUIRES_SHARING ?? "").trim().toLowerCase();
  return !(v === "0" || v === "false" || v === "off");
}

/** Whether this owner may use voice. Never throws: a DB problem answers true (fail open, voice is not a privacy risk). */
export async function voiceAllowedFor(ownerUserId) {
  if (!voiceRequiresSharing() || ownerUserId === null || ownerUserId === undefined) return true;
  try {
    return await readInsightsContribution(ownerUserId);
  } catch {
    return true;
  }
}
