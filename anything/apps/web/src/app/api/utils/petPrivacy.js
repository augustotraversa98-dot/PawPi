import sql from "@/app/api/utils/sql";

// Private accounts (migration 0191). An owner's account is public (default) or private. For a private owner's pets, someone
// who does not follow sees no moments, no followers / following and no pet details (species, breed, age, gender, dates):
// only the name, handle and photo, so they know whom they are asking to follow. The database enforces the content part
// itself (posts / paws / barks / follows read through app_can_view_pet); the API withholds the details.
//
// Health data never depends on this: logs, clinical history, routines and vet records are owner / grant scoped whatever
// the account setting.
//
// Until 0191 is applied every account is public and the routes behave exactly as before. The probe below is what tells
// them apart. A positive answer is cached for the life of the process (the schema does not go away); a negative one is
// asked again next time, so the routes switch on by themselves once the migration has been approved.

let schemaReady = false;

/** @returns {Promise<boolean>} whether migration 0191 is applied */
export async function privacySchemaReady() {
  if (schemaReady) return true;
  try {
    const rows = await sql`SELECT to_regprocedure('public.app_can_view_pet(integer)') IS NOT NULL AS ready`;
    schemaReady = rows?.[0]?.ready === true;
  } catch {
    schemaReady = false;
  }
  return schemaReady;
}

/** Test seam: forget the cached answer. */
export function resetPrivacySchemaCache() {
  schemaReady = false;
}

/**
 * How one pet looks to the signed-in caller.
 * @returns {Promise<{ ready: boolean, isPrivate: boolean, canView: boolean, manages: boolean }>}
 *   isPrivate: the pet's owner has a private account. canView: the caller may see its social content.
 *   manages: the caller owns it or is family of it.
 */
export async function petPrivacyFor(petId) {
  if (!(await privacySchemaReady())) return { ready: false, isPrivate: false, canView: true, manages: false };
  const rows = await sql`
    SELECT app_pet_owner_private(${petId}) AS is_private,
           app_can_view_pet(${petId}) AS can_view,
           app_user_manages_pet(${petId}) AS manages
  `;
  const r = rows?.[0] ?? {};
  return { ready: true, isPrivate: r.is_private === true, canView: r.can_view === true, manages: r.manages === true };
}

/** Whether the caller's pet `requesterPetId` has a pending request to follow `targetPetId`. */
export async function hasPendingFollowRequest(requesterPetId, targetPetId) {
  if (!requesterPetId || !(await privacySchemaReady())) return false;
  const rows = await sql`
    SELECT 1 FROM pet_follow_requests
    WHERE requester_pet_id = ${requesterPetId} AND target_pet_id = ${targetPetId}
    LIMIT 1
  `;
  return rows.length > 0;
}

// The fields a non-follower may see of a private owner's pet.
export function lockedPetCard(pet) {
  return { id: pet.id, name: pet.name, handle: pet.handle ?? null, avatar_url: pet.avatar_url ?? null };
}
