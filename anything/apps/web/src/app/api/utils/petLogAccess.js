// resolvePetLogOwner — the shared owner-OR-family write gate for pet HEALTH/WALK logs (FF2).
//
// Health-log tables use `owner_user_id` as the SHARED storage + read key: 0049's family policies
// (`*_family_all`) gate writes on `app_user_has_pet_family(pet_id)` — pet access, NOT an owner-match
// — and the E13 care-ring anchors a caregiver's contribution to the pet's OWNER (the ring's
// storage/tz anchor). So a family caregiver's log is written with `owner_user_id = the pet's owner`,
// keeping it visible to the whole household and counted by the owner-scoped ring/weekly-digest.
//
// This mirrors care-ring's resolveOwnerGate but for the FAMILY write scope: per 0049 only a `family`
// grantee may write health logs (a `caregiver`/Viewer gets read-only), so a Viewer is rejected here
// with the same 403 the owner-only gate returned — the app never issues a write it knows RLS denies.
//
// callerId = the caller's already-resolved user_profiles.id.
// Returns { ownerUserId, isOwner, role } on success (role = 'owner' | 'family' | 'caregiver'), or { error, status, code? } to return verbatim.
// Degrades cleanly pre-0049 (missing app_user_has_pet_family → the caller is simply not a caregiver).

import sql from "./sql";
import { withSavepoint } from "./requestContext";

const MISSING_FN = "42883";
const MISSING_TABLE = "42P01";

// options.allowCaregiver (default false): ALSO admit an active, unexpired CAREGIVER grantee. Only the health LOG routes pass it
// (owner decision 2, 2026-11-23: a caregiver can log / complete tasks). The vet record, media and uploads keep the default, so a
// caregiver stays read-only there (and 0139 gives them INSERT on the log tables only).
// options.logTable: the health_* table the caller is about to INSERT into. Used ONLY for a caregiver-only grantee: before
// 0139 is applied the table has no <logTable>_caregiver_insert policy, so the INSERT would fail inside the request
// transaction (a blanket 500). When that policy is absent we answer a friendly 403 up front instead.
// options.familyPolicy = { table, policy } (PR3b): the WRITE policy a FAMILY grantee relies on for the table the caller is about to
// INSERT into (e.g. pet_vaccinations_family_all, added by 0141). When the caller is a family grantee (not the owner) and that policy is
// absent — the migration is not applied yet — answer a friendly 403 `family_write_unavailable` up front instead of letting RLS abort the
// request transaction (a blanket 500). Owners never pay for this probe.
const INT4_MAX = 2147483647;
export function isPetIdLike(petId) {
  const s = String(petId).trim();
  return /^\d{1,10}$/.test(s) && Number(s) >= 1 && Number(s) <= INT4_MAX;
}

export async function resolvePetLogOwner(callerId, petId, { allowCaregiver = false, logTable = null, familyPolicy = null } = {}) {
  if (callerId == null) return { error: "User profile not found", status: 404 };
  if (!petId) return { error: "petId is required", status: 400 };
  // pets.id is an int4: a non-numeric or out-of-range id (e.g. "abc", "1.5", "99999999999") made Postgres reject the parameter
  // (22P02 / 22003) inside the first SELECT, counted as a DB error and answered 500. Refuse it here with a clean 400 instead.
  if (!isPetIdLike(petId)) return { error: "petId must be a positive integer", status: 400 };

  // Owner fast-path: the caller owns the pet → they are the anchor.
  const owned = await sql`
    SELECT owner_user_id FROM pets WHERE id = ${petId} AND owner_user_id = ${callerId} LIMIT 1
  `;
  if (owned.length > 0) return { ownerUserId: callerId, isOwner: true, role: "owner" };

  // Otherwise: an ACTIVE, UNEXPIRED FAMILY grantee may write (0049); a caregiver only when allowCaregiver (log routes).
  let isFamily = false;
  let isFamilyRole = false; // a FAMILY grantee specifically (isFamily is "any admitted grantee" on the allowCaregiver path)
  let caregiverOnly = false;
  try {
    await withSavepoint(async () => {
      if (allowCaregiver) {
        const [r] = await sql`
          SELECT app_user_has_pet_access(${petId}) AS ok, app_user_has_pet_family(${petId}) AS fam
        `;
        isFamily = !!r?.ok;
        isFamilyRole = !!r?.fam;
        caregiverOnly = !!r?.ok && !r?.fam;
      } else {
        const [r] = await sql`SELECT app_user_has_pet_family(${petId}) AS ok`;
        isFamily = !!r?.ok;
        isFamilyRole = !!r?.ok;
      }
    });
  } catch (e) {
    if (e?.code !== MISSING_FN && e?.code !== MISSING_TABLE) throw e; // pre-0049 → not a caregiver
  }
  if (!isFamily) {
    // Same denial as always — plus, when the caller USED to be a member (revoked / left / expired), a machine-readable code so a client can
    // drop its cached copy of the pet at once instead of waiting out a stale window. Only on this denial path (no cost for allowed callers).
    return { error: "Pet not found or access denied", status: 403, ...((await endedMembershipCode(callerId, petId)) ?? {}) };
  }

  // A caregiver may only APPEND to a log table, via <table>_caregiver_insert (0139). Without it (migration not applied yet)
  // refuse cleanly rather than let RLS abort the request transaction.
  if (caregiverOnly && logTable) {
    const policy = `${logTable}_caregiver_insert`;
    const present = await sql`
      SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = ${logTable} AND policyname = ${policy} LIMIT 1
    `;
    if (present.length === 0) {
      return { error: "Logging for caregivers isn't available yet.", status: 403, code: "caregiver_logging_unavailable" };
    }
  }

  // A FAMILY grantee writing to a table whose family policy comes from a later migration: refuse cleanly while it is absent.
  if (isFamilyRole && familyPolicy && !(await policyExists(familyPolicy.table, familyPolicy.policy))) {
    return { error: "Editing this isn't available for family members yet.", status: 403, code: "family_write_unavailable" };
  }

  // Anchor the write to the pet's ACTUAL owner (grantee can read the pet via 0049 pets_grantee_read).
  const [p] = await sql`SELECT owner_user_id FROM pets WHERE id = ${petId} LIMIT 1`;
  if (!p) return { error: "Pet not found or access denied", status: 403 };
  return { ownerUserId: p.owner_user_id, isOwner: false, role: caregiverOnly ? "caregiver" : "family" };
}

// { code: 'pet_access_revoked' } when the caller holds an ENDED grant on this pet (revoked / left, or an active grant past its expiry); else null.
// The grantee can read their own grants under RLS. Best-effort: any trouble answers "no code" (the plain denial stands).
async function endedMembershipCode(callerId, petId) {
  try {
    let code = null;
    await withSavepoint(async () => {
      const rows = await sql`
        SELECT 1 FROM pet_caregivers
        WHERE pet_id = ${petId} AND grantee_user_id = ${callerId}
          AND (status IN ('revoked', 'left') OR (status = 'active' AND expires_at IS NOT NULL AND expires_at <= now()))
        LIMIT 1
      `;
      if (rows.length > 0) code = { code: "pet_access_revoked" };
    });
    return code;
  } catch {
    return null;
  }
}

// Does policy `policy` exist on public.`table`? (pg_policies is readable by pawpi_app.) Used to degrade to a friendly 403 while a
// migration that adds the policy has not been applied yet.
export async function policyExists(table, policy) {
  const rows = await sql`
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = ${table} AND policyname = ${policy} LIMIT 1
  `;
  return rows.length > 0;
}
