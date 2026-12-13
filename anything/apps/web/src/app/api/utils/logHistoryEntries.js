// Registrar > Historial: the logs of one dog since a moment, newest first, as { type, id, at, notes, data }. Shared by
// GET /api/health/log-history (the list the owner scrolls and searches) and POST /api/smart-entry/history-edit (the list
// a spoken change is matched against), so both see exactly the same entries.

import sql from "@/app/api/utils/sql";

export const PER_TYPE_LIMIT = 200;

const iso = (v) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

/** Pure: the fields the app shows for each log type (never the whole row). */
export function toEntry(type, row) {
  const pick = (...keys) => Object.fromEntries(keys.filter((k) => row[k] != null).map((k) => [k, row[k]]));
  const base = { type, id: row.id, at: iso(type === "walk" ? row.start_time : row.logged_at), notes: row.notes || null };
  // "Última edición" (0208): when a person last changed the entry itself. Absent when never edited, or before 0208.
  if (row.edited_at) base.editedAt = iso(row.edited_at);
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

/** Every log of the dog (household anchor `owner`) since the ISO instant `since`, newest first. */
export async function loadHistoryEntries(petId, owner, since) {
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

  return [
    ...food.map((r) => toEntry("food", r)),
    ...walk.map((r) => toEntry("walk", r)),
    ...poo.map((r) => toEntry("poo", r)),
    ...pee.map((r) => toEntry("pee", r)),
    ...vomit.map((r) => toEntry("vomit", r)),
    ...weight.map((r) => toEntry("weight", r)),
    ...mobility.map((r) => toEntry("mobility", r)),
    ...generalChecks.map((r) => toEntry("general_check", r)),
  ].sort((a, b) => new Date(b.at) - new Date(a.at));
}
