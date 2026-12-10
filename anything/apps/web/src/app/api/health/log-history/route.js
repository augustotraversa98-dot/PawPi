// Registrar > Historial: every log of one dog in the last N days, newest first, so the owner can find an entry again,
// add or fix its note, or delete it when it was logged by mistake (Tats, Dec 2026: "everything that is logged, for the
// owner to find it easy and adjust it, add notes"). Meds live in the medical record (dose history, #1091) and photos in
// Photo History, so they are not repeated here.
//
// GET    ?petId=&days=30   → { entries: [{ type, id, at, notes, data }], canEdit }
// PATCH  ?type=&id=  { notes }  → set / clear the entry's note
// DELETE ?type=&id=            → delete the entry
// Reading follows the log routes (owner or anyone the dog is shared with); changing is owner or family (utils/logNote).

import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolvePetLogOwner, isPetIdLike } from "@/app/api/utils/petLogAccess";
import { patchLogNote, deleteLog } from "@/app/api/utils/logNote";

export const HISTORY_TABLES = {
  food: "health_food_logs",
  walk: "health_walk_logs",
  poo: "health_poo_logs",
  pee: "health_pee_logs",
  vomit: "health_vomit_logs",
  weight: "health_weight_logs",
  mobility: "health_mobility_logs",
  general_check: "health_general_checks",
};

const DEFAULT_DAYS = 30;
const MAX_DAYS = 90;
const PER_TYPE_LIMIT = 200;

const iso = (v) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

/** Pure: the fields the app shows for each log type (never the whole row). */
export function toEntry(type, row) {
  const pick = (...keys) => Object.fromEntries(keys.filter((k) => row[k] != null).map((k) => [k, row[k]]));
  const base = { type, id: row.id, at: iso(type === "walk" ? row.start_time : row.logged_at), notes: row.notes || null };
  switch (type) {
    case "food":
      return { ...base, data: pick("meal_type", "food_name", "amount", "appetite", "water_intake", "finished_meal") };
    case "walk":
      return { ...base, data: pick("duration_minutes", "distance", "pace", "energy_after") };
    case "poo":
      return { ...base, data: pick("amount", "shape", "color", "blood", "mucus", "straining") };
    case "pee":
      return { ...base, data: pick("frequency", "volume", "color") };
    case "vomit":
      return { ...base, data: pick("number_of_episodes", "appearance") };
    case "weight":
      return { ...base, data: pick("weight", "weight_unit") };
    case "mobility":
      return { ...base, data: pick("limping", "stiffness", "difficulty_standing") };
    case "general_check":
      return { ...base, data: pick("mood", "energy") };
    default:
      return { ...base, data: {} };
  }
}

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const userProfiles = await sql`SELECT id FROM user_profiles WHERE auth_user_id = ${session.user.id}`;
    if (userProfiles.length === 0) return Response.json({ error: "User profile not found" }, { status: 404 });
    const callerId = userProfiles[0].id;

    const { searchParams } = new URL(request.url);
    const petId = searchParams.get("petId");
    if (!petId || !isPetIdLike(petId)) return Response.json({ error: "petId is required" }, { status: 400 });
    const rawDays = parseInt(searchParams.get("days") || String(DEFAULT_DAYS), 10);
    const days = Number.isFinite(rawDays) ? Math.min(Math.max(rawDays, 1), MAX_DAYS) : DEFAULT_DAYS;
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    // The dog's household anchor, when the caller may read it (owner, or the dog is shared with them).
    const [pet] = await sql`
      SELECT owner_user_id FROM pets
      WHERE id = ${petId} AND (owner_user_id = ${callerId} OR app_user_has_pet_access(id))
      LIMIT 1
    `;
    if (!pet) return Response.json({ error: "Pet not found or access denied" }, { status: 403 });
    const owner = pet.owner_user_id;

    const [food, walk, poo, pee, vomit, weight, mobility, generalChecks] = await Promise.all([
      sql`SELECT * FROM health_food_logs WHERE pet_id = ${petId} AND owner_user_id = ${owner} AND logged_at >= ${since}
          ORDER BY logged_at DESC LIMIT ${PER_TYPE_LIMIT}`,
      sql`SELECT * FROM health_walk_logs WHERE pet_id = ${petId} AND owner_user_id = ${owner} AND start_time >= ${since}
          ORDER BY start_time DESC LIMIT ${PER_TYPE_LIMIT}`,
      sql`SELECT * FROM health_poo_logs WHERE pet_id = ${petId} AND owner_user_id = ${owner} AND logged_at >= ${since}
          ORDER BY logged_at DESC LIMIT ${PER_TYPE_LIMIT}`,
      sql`SELECT * FROM health_pee_logs WHERE pet_id = ${petId} AND owner_user_id = ${owner} AND logged_at >= ${since}
          ORDER BY logged_at DESC LIMIT ${PER_TYPE_LIMIT}`,
      sql`SELECT * FROM health_vomit_logs WHERE pet_id = ${petId} AND owner_user_id = ${owner} AND logged_at >= ${since}
          ORDER BY logged_at DESC LIMIT ${PER_TYPE_LIMIT}`,
      sql`SELECT * FROM health_weight_logs WHERE pet_id = ${petId} AND owner_user_id = ${owner} AND logged_at >= ${since}
          ORDER BY logged_at DESC LIMIT ${PER_TYPE_LIMIT}`,
      sql`SELECT * FROM health_mobility_logs WHERE pet_id = ${petId} AND owner_user_id = ${owner} AND logged_at >= ${since}
          ORDER BY logged_at DESC LIMIT ${PER_TYPE_LIMIT}`,
      sql`SELECT * FROM health_general_checks WHERE pet_id = ${petId} AND owner_user_id = ${owner} AND logged_at >= ${since}
          ORDER BY logged_at DESC LIMIT ${PER_TYPE_LIMIT}`,
    ]);

    const entries = [
      ...food.map((r) => toEntry("food", r)),
      ...walk.map((r) => toEntry("walk", r)),
      ...poo.map((r) => toEntry("poo", r)),
      ...pee.map((r) => toEntry("pee", r)),
      ...vomit.map((r) => toEntry("vomit", r)),
      ...weight.map((r) => toEntry("weight", r)),
      ...mobility.map((r) => toEntry("mobility", r)),
      ...generalChecks.map((r) => toEntry("general_check", r)),
    ].sort((a, b) => new Date(b.at) - new Date(a.at));

    // Owner or family may change entries; a caregiver (or a viewer) only reads.
    const access = await resolvePetLogOwner(callerId, petId);
    return Response.json({ entries, days, canEdit: !access.error }, { status: 200 });
  } catch (error) {
    console.error("[health/log-history] Error fetching history:", error);
    return Response.json({ error: "Failed to fetch history" }, { status: 500 });
  }
}

function tableFor(request) {
  const type = new URL(request.url).searchParams.get("type");
  return Object.prototype.hasOwnProperty.call(HISTORY_TABLES, type) ? HISTORY_TABLES[type] : null;
}

async function PATCH(request) {
  try {
    const table = tableFor(request);
    if (!table) return Response.json({ error: "Unknown log type" }, { status: 400 });
    return await patchLogNote(request, table);
  } catch (error) {
    console.error("[health/log-history] Error editing note:", error);
    return Response.json({ error: "Failed to edit note" }, { status: 500 });
  }
}

async function DELETE(request) {
  try {
    const table = tableFor(request);
    if (!table) return Response.json({ error: "Unknown log type" }, { status: 400 });
    return await deleteLog(request, table);
  } catch (error) {
    console.error("[health/log-history] Error deleting log:", error);
    return Response.json({ error: "Failed to delete log" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedGET as GET, wrappedPATCH as PATCH, wrappedDELETE as DELETE };
