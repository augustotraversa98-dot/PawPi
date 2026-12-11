import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { knownTopics, reminderTypesOf } from "@/app/api/utils/smartEntry/known";

// GET /api/smart-entry/known?petId=…&today=YYYY-MM-DD → { topics: { rabies: { known, last, due, reminder }, food: { known, count }, … } }
// What is already on file for each guided Quick add topic, so guided mode asks only what is missing and someone who joined a pet
// with a code hears what the other person already filled in. Same gate as /parse (the pet's owner or a family member; a caregiver
// is read-only and gets no guided mode). Reads only, each table in its own savepoint: a table missing on an older database reads
// as "nothing on file" instead of failing the whole answer.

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

const readToday = (value) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : new Date().toISOString().slice(0, 10));

const known = withRequestContext(async (request) => {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  const petId = url.searchParams.get("petId");
  const today = readToday(url.searchParams.get("today"));

  const callerId = await resolveUserId(session.user.id);
  const gate = await resolvePetLogOwner(callerId, petId);
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });
  if (!(await canUseSmartEntry(callerId))) return Response.json({ error: "Quick add isn't available for this account" }, { status: 403 });

  const pet = Number(petId);
  const anchor = gate.ownerUserId;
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
  return Response.json({ topics });
});

async function GET(request) {
  if (!isSmartEntryEnabled()) return smartEntryDisabledResponse();
  try {
    return await known(request);
  } catch (error) {
    console.error(`[smart-entry] known failed (${error?.name || "Error"}${error?.code ? ` ${error.code}` : ""})`);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}

export { GET };
