// Whose shared allowance a paid AI / voice call counts against (on top of the caller's own per-person limits).
//
// The per-person caps (utils/rateLimit.js) stop one account from running up costs. They do not stop an owner from
// inviting several "family members" to the same dog: each extra account brings a fresh allowance. So every paid call
// ALSO counts toward one shared allowance of the pet's OWNER ("<family>_owner_daily" / "_owner_monthly", subject
// "owner:<id>"), whoever in the family makes it. About 1.5x one person's allowance: a real family logging the same dog
// never meets it, and ten invited accounts add nothing.
//
// The payer:
//   - a call about a pet (or several): the owner of each pet the caller can reach (owner, family or caregiver);
//   - a call without a pet: the caller when they own a pet; otherwise the owner who shared a pet with them (an invited
//     member with no dog of their own); otherwise the caller.
// A pet the caller cannot reach is ignored (no error, no hint): the call then counts as one without a pet.

import sql from "@/app/api/utils/sql";
import { withSavepoint } from "@/app/api/utils/requestContext";
import { enforceRateLimit, RATE_LIMITS } from "@/app/api/utils/rateLimit";
import { isPetIdLike } from "@/app/api/utils/petLogAccess";

/** The owner of a pet the caller can reach (owner, active family or caregiver grant), or null. */
async function reachableOwner(callerId, petId) {
  if (!isPetIdLike(petId)) return null;
  const [row] = await sql`
    SELECT p.owner_user_id
    FROM pets p
    WHERE p.id = ${Number(petId)}
      AND (
        p.owner_user_id = ${callerId}
        OR EXISTS (
          SELECT 1 FROM pet_caregivers g
          WHERE g.pet_id = p.id
            AND g.grantee_user_id = ${callerId}
            AND g.status = 'active'
            AND (g.expires_at IS NULL OR g.expires_at > now())
        )
      )
    LIMIT 1
  `;
  return row?.owner_user_id ?? null;
}

/** The payer of a call that names no pet. */
async function householdOwner(callerId) {
  const [row] = await sql`
    SELECT CASE
      WHEN EXISTS (SELECT 1 FROM pets WHERE owner_user_id = ${callerId}) THEN ${callerId}::int
      ELSE (
        SELECT min(g.owner_user_id) FROM pet_caregivers g
        WHERE g.grantee_user_id = ${callerId}
          AND g.status = 'active'
          AND (g.expires_at IS NULL OR g.expires_at > now())
      )
    END AS payer
  `;
  return row?.payer ?? callerId;
}

/**
 * The distinct payers for this call. Never throws: on any trouble (e.g. a missing table in a test database) the caller
 * pays, so the per-person limits and this one still hold.
 */
export async function aiPayers(callerId, petIds = []) {
  if (callerId == null) return [];
  try {
    return await withSavepoint(async () => {
      const owners = new Set();
      for (const petId of [...new Set((petIds ?? []).filter((id) => id != null).map(Number))].slice(0, 10)) {
        const owner = await reachableOwner(callerId, petId);
        if (owner != null) owners.add(Number(owner));
      }
      if (owners.size === 0) owners.add(Number(await householdOwner(callerId)));
      return [...owners];
    });
  } catch (error) {
    console.error("[aiPayer] payer lookup failed, counting the caller:", error?.message || error);
    return [Number(callerId)];
  }
}

/**
 * Count this call in the shared owner allowance of every payer. Returns the 429 to send back, or null.
 * `family` is the feature's bucket family, e.g. "smart_entry_parse".
 */
export async function enforceOwnerLimits(family, request, payers) {
  const buckets = [`${family}_owner_daily`, `${family}_owner_monthly`].filter((b) => RATE_LIMITS?.[b]);
  for (const payer of payers) {
    for (const bucket of buckets) {
      const limited = await enforceRateLimit(bucket, request, { subject: `owner:${payer}` });
      if (limited) return limited;
    }
  }
  return null;
}

// Same probe as rateLimit.js: outside a request transaction (route unit tests with a mocked `sql`) the limiter counts
// nothing, so the payer lookup is skipped too and adds no query.
function inRequestTransaction() {
  try {
    return typeof sql.savepoint === "function";
  } catch {
    return false;
  }
}

/** Both steps for a route: find the payers, then count. */
export async function enforceAiOwnerLimit(family, request, callerId, petIds = []) {
  if (!inRequestTransaction()) return null;
  return enforceOwnerLimits(family, request, await aiPayers(callerId, petIds));
}

/** The pets a JSON body names (petId or petIds), as given; aiPayers checks access. Optional: older apps send none. */
export function petIdsFrom(body) {
  if (Array.isArray(body?.petIds)) return body.petIds.slice(0, 10);
  return body?.petId != null ? [body.petId] : [];
}

/** The pets a multipart route names in its query (?petId=1&petId=2), read before the body. */
export function petIdsFromQuery(request) {
  try {
    return new URL(request.url).searchParams.getAll("petId").slice(0, 10);
  } catch {
    return [];
  }
}
