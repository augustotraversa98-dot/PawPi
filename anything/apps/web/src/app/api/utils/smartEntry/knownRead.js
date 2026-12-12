// What PawPi already knows about one pet, read from its records (shared by /known and /converse). Reads only, each table
// in its own savepoint: a table missing on an older database reads as "nothing on file" instead of failing the answer.

import sql from "@/app/api/utils/sql";
import { withSavepoint } from "@/app/api/utils/requestContext";
import { knownTopics, reminderTypesOf } from "./known";

const MISSING_TABLE = "42P01";
const MISSING_COLUMN = "42703";

async function rowsOf(query) {
  try {
    let rows = [];
    await withSavepoint(async () => {
      rows = await query();
    });
    return rows;
  } catch (error) {
    if (error?.code === MISSING_TABLE || error?.code === MISSING_COLUMN) return [];
    throw error;
  }
}

/** { topics } for the pet, as knownTopics shapes them. `anchor`: the pet's log owner (resolvePetLogOwner). */
export async function readKnownTopics({ petId, anchor, today }) {
  const pet = Number(petId);
  const [vaccinations, preventives, routines, weightLogs, petRows, medications, allergies, conditions] = await Promise.all([
    rowsOf(
      () => sql`SELECT name, date_given::text AS date_given, expires_on::text AS expires_on FROM pet_vaccinations
        WHERE pet_id = ${pet} AND owner_user_id = ${anchor} AND deleted_at IS NULL ORDER BY date_given DESC NULLS LAST LIMIT 50`,
    ),
    rowsOf(
      () => sql`SELECT product_name, treatment_type, last_given::text AS last_given, next_due::text AS next_due FROM pet_preventive_treatments
        WHERE pet_id = ${pet} AND owner_user_id = ${anchor} AND deleted_at IS NULL ORDER BY last_given DESC NULLS LAST LIMIT 50`,
    ),
    rowsOf(
      () => sql`SELECT routine_type, medical_care_details FROM routines
        WHERE pet_id = ${pet} AND owner_user_id = ${anchor} AND deleted_at IS NULL AND is_active IS NOT FALSE LIMIT 100`,
    ),
    rowsOf(
      () => sql`SELECT weight, weight_unit, created_at::date::text AS date FROM health_weight_logs
        WHERE pet_id = ${pet} AND owner_user_id = ${anchor} ORDER BY created_at DESC LIMIT 1`,
    ),
    rowsOf(() => sql`SELECT weight, weight_unit FROM pets WHERE id = ${pet} LIMIT 1`),
    rowsOf(
      () => sql`SELECT name, end_date::text AS end_date FROM pet_medications
        WHERE pet_id = ${pet} AND owner_user_id = ${anchor} AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 20`,
    ),
    rowsOf(() => sql`SELECT allergen FROM pet_allergies WHERE pet_id = ${pet} AND owner_user_id = ${anchor} ORDER BY created_at DESC LIMIT 20`),
    rowsOf(() => sql`SELECT condition FROM pet_conditions WHERE pet_id = ${pet} AND owner_user_id = ${anchor} ORDER BY created_at DESC LIMIT 20`),
  ]);

  const topics = knownTopics(
    {
      vaccinations,
      preventives,
      routines,
      reminderTypes: reminderTypesOf(routines),
      // The latest weigh-in, else the weight typed when the pet was created.
      weight: weightLogs[0] || (petRows[0] ? { ...petRows[0], date: null } : null),
      medications,
      allergies,
      conditions,
    },
    today,
  );
  return topics;
}
