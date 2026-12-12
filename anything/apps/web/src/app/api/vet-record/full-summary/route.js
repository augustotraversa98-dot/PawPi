import { normalizeWeightUnit } from "@/app/api/utils/weightUnitAlias";
import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { buildMedsSummary } from "./medsSummary";

// Real, date-ranged Vet Summary aggregation (ticket 2.50 Part A). Pulls ALL of a pet's
// health data for [from, to], scoped by pet_id + owner_user_id (owner-only — RLS enforces it
// too). Replaces the fake mockSummaryData. This is NOT a diagnosis — it's structured data to
// prepare a vet conversation.
//
// GET /api/vet-record/full-summary?petId=&from=YYYY-MM-DD&to=YYYY-MM-DD

const lower = (s) => (s || "").toString().toLowerCase();
const isLowAppetite = (a) => /low|poor|decreas|reduc|none|skip|refus/.test(lower(a));

// Quick Check ("general check") body areas. The mobile modal stores the per-area detail in
// the `areas` jsonb keyed by these canonical keys; the 6 physical areas also mirror into flat
// *_status columns, so a "changed" mark can be read from either source (jsonb preferred).
const GC_FLAT_STATUS_COL = {
  eyes: "eyes_status",
  ears: "ears_status",
  teeth: "teeth_status",
  skin: "skin_fur_status",
  paws: "paws_status",
  face: "face_status",
};
const GC_AREA_KEYS = ["eyes", "ears", "teeth", "skin", "paws", "face", "mood", "energy"];

// jsonb comes back parsed from porsager; guard the pre-0118 (null) and legacy string cases.
const asObject = (v) => {
  if (v && typeof v === "object" && !Array.isArray(v)) return v;
  if (typeof v === "string") {
    try {
      const p = JSON.parse(v);
      return p && typeof p === "object" && !Array.isArray(p) ? p : {};
    } catch {
      return {};
    }
  }
  return {};
};

// The old Today quick meal log stored this English UI text as the note; it is not something the owner wrote.
const AUTO_NOTES = new Set(["Logged as usual"]);
export const OWNER_NOTES_LIMIT = 30;

/** Pure: the owner's notes on the window's logs, newest first: [{ type, at, text }] (at most OWNER_NOTES_LIMIT). */
export function buildOwnerNotes({ food = [], walks = [], poo = [], pee = [], vomit = [], weight = [], generalChecks = [] }) {
  const out = [];
  const add = (type, rows, timeKey = "logged_at") => {
    for (const r of rows || []) {
      const text = typeof r?.notes === "string" ? r.notes.trim() : "";
      if (!text || AUTO_NOTES.has(text)) continue;
      const at = r[timeKey];
      out.push({ type, at: at instanceof Date ? at.toISOString() : at, text });
    }
  };
  add("food", food);
  add("walk", walks, "start_time");
  add("poo", poo);
  add("pee", pee);
  add("vomit", vomit);
  add("weight", weight);
  add("general_check", generalChecks);
  out.sort((a, b) => new Date(b.at) - new Date(a.at));
  return out.slice(0, OWNER_NOTES_LIMIT);
}

// The timestamp and date columns the reads above return. Inside a json array they come back as strings; revived
// to Date so every row reads exactly as porsager returned it as a plain row (Response.json writes Dates as ISO).
const DATE_KEYS = new Set([
  "logged_at", "given_at", "created_at", "start_time", "date_given", "note_date",
  "deleted_at", "scheduled_date", "dismissed_at", "birthday",
]);

/** Pure: a copy of a json row with its timestamp/date fields turned back into Date objects. */
export function reviveDates(r) {
  if (!r || typeof r !== "object") return r;
  const out = { ...r };
  for (const k of Object.keys(out)) {
    if (DATE_KEYS.has(k) && typeof out[k] === "string") {
      const d = new Date(out[k]);
      if (!Number.isNaN(d.getTime())) out[k] = d;
    }
  }
  return out;
}

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = await resolveUserId(session.user.id);
    if (!userId) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const { searchParams } = new URL(request.url);
    const petId = parseInt(searchParams.get("petId"));
    const from = searchParams.get("from");
    const to = searchParams.get("to");
    if (!Number.isInteger(petId) || !from || !to) {
      return Response.json({ error: "petId, from and to are required" }, { status: 400 });
    }

    const f = `${from}T00:00:00Z`;
    const t = `${to}T23:59:59Z`;

    // ONE statement for the pet check and all 17 reads (Historia clínica speed, Dec 2026). They were 18 statements
    // (1 + a Promise.all of 17), but on the request's single connection porsager sends a parameterised statement the
    // connection has not prepared yet as Parse+Describe, WAITS, then Bind+Execute, and nothing overlaps
    // (docs/perf-audit-2026-10-23.md §6.1). This screen is opened rarely, so they were almost always cold:
    // about 5 s in production. Each list is the same SELECT as before, returned as a json array; numerics are cast to
    // text and dates revived below, so every row reads exactly as porsager returned it before.
    const [row] = await sql`
      SELECT
        (SELECT to_jsonb(p) FROM (
          SELECT id, name, breed, species, birthday FROM pets
          WHERE id = ${petId} AND owner_user_id = ${userId}
        ) p) AS pet,
        (SELECT COALESCE(jsonb_agg(x ORDER BY x.logged_at DESC), '[]'::jsonb) FROM (
          SELECT logged_at, amount, appetite, water_intake, notes FROM health_food_logs
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND logged_at BETWEEN ${f} AND ${t}
        ) x) AS food,
        (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (
          SELECT logged_at, amount, shape, color, blood, mucus, straining, notes FROM health_poo_logs
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND logged_at BETWEEN ${f} AND ${t}
        ) x) AS poo,
        (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (
          SELECT logged_at, frequency, color, difficulty_peeing, pain_or_crying, blood_visible, increased_thirst, notes
          FROM health_pee_logs
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND logged_at BETWEEN ${f} AND ${t}
        ) x) AS pee,
        (SELECT COALESCE(jsonb_agg(x ORDER BY x.logged_at DESC), '[]'::jsonb) FROM (
          SELECT logged_at, number_of_episodes, appearance, relation_to_food, notes FROM health_vomit_logs
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND logged_at BETWEEN ${f} AND ${t}
        ) x) AS vomit,
        (SELECT COALESCE(jsonb_agg(x ORDER BY x.logged_at ASC), '[]'::jsonb) FROM (
          SELECT logged_at, weight::text AS weight, weight_unit, notes FROM health_weight_logs
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND logged_at BETWEEN ${f} AND ${t}
        ) x) AS weight,
        (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (
          SELECT name, dose, status, given_at, notes, reaction_or_issue, routine_id, medical_care_item_id, care_type
          FROM health_medical_care_logs
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND given_at BETWEEN ${f} AND ${t}
        ) x) AS meds,
        (SELECT COALESCE(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
          SELECT created_at, body_area, image_url FROM health_photo_checks
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND created_at BETWEEN ${f} AND ${t}
        ) x) AS photos,
        (SELECT COALESCE(jsonb_agg(x ORDER BY x.start_time DESC), '[]'::jsonb) FROM (
          SELECT start_time, duration_minutes, distance::text AS distance, notes FROM health_walk_logs
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND start_time BETWEEN ${f} AND ${t}
        ) x) AS walks,
        (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (
          SELECT logged_at, check_type FROM health_wellness_logs
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND logged_at BETWEEN ${f} AND ${t}
        ) x) AS wellness,
        -- Quick Checks (health_general_checks): the missing source that made the summary read
        -- "0 things logged" when a pet had only Quick Checks in the window. The areas column (0118) carries
        -- the per-area status/changes/notes; the flat *_status columns are a pre-0118 fallback.
        (SELECT COALESCE(jsonb_agg(x ORDER BY x.logged_at DESC), '[]'::jsonb) FROM (
          SELECT logged_at, areas, eyes_status, ears_status, teeth_status,
                 skin_fur_status, paws_status, face_status, notes
          FROM health_general_checks
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND logged_at BETWEEN ${f} AND ${t}
        ) x) AS general_checks,
        (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (
          SELECT allergen, severity FROM pet_allergies WHERE pet_id = ${petId} AND owner_user_id = ${userId}
        ) x) AS allergies,
        (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (
          SELECT condition, status FROM pet_conditions WHERE pet_id = ${petId} AND owner_user_id = ${userId}
        ) x) AS conditions,
        (SELECT COALESCE(jsonb_agg(x ORDER BY x.date_given DESC NULLS LAST), '[]'::jsonb) FROM (
          SELECT name, date_given FROM pet_vaccinations WHERE pet_id = ${petId} AND owner_user_id = ${userId}
        ) x) AS vaccinations,
        (SELECT COALESCE(jsonb_agg(x ORDER BY x.note_date DESC), '[]'::jsonb) FROM (
          SELECT note_date, note, vet_name FROM vet_notes
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND note_date BETWEEN ${from} AND ${to}
        ) x) AS notes,
        -- Meds set up as routines (ibuprofen, flea & tick…), their skipped doses, and current hand-added meds.
        -- A routine deleted during the window (a finished antibiotic course) was still taken in it: its skips count too.
        (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (
          SELECT id, medical_care_details, deleted_at FROM routines
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND routine_type = 'medical_care'
            AND (deleted_at IS NULL OR deleted_at >= ${f})
        ) x) AS med_routines,
        (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (
          SELECT routine_id, instance_key, scheduled_date, dismissed_at FROM reminder_dismissals
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND scheduled_date BETWEEN ${from} AND ${to}
        ) x) AS med_dismissals,
        (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (
          SELECT name, dose, frequency FROM pet_medications
          WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND status = 'active' AND deleted_at IS NULL
        ) x) AS pet_meds
    `;
    if (!row?.pet) {
      return Response.json({ error: "Pet not found or not yours" }, { status: 403 });
    }
    const pet = reviveDates(row.pet);
    const list = (key) => (Array.isArray(row[key]) ? row[key] : []).map(reviveDates);
    const food = list("food");
    const poo = list("poo");
    const pee = list("pee");
    const vomit = list("vomit");
    const weight = list("weight");
    const meds = list("meds");
    const photos = list("photos");
    const walks = list("walks");
    const wellness = list("wellness");
    const generalChecks = list("general_checks");
    const allergies = list("allergies");
    const conditions = list("conditions");
    const vaccinations = list("vaccinations");
    const notes = list("notes");
    const medRoutines = list("med_routines");
    const medDismissals = list("med_dismissals");
    const petMeds = list("pet_meds");

    // Meds: every routine care item + current medication, with given / skipped / issues and the dose notes.
    const medsSummary = buildMedsSummary({
      logs: meds,
      routines: medRoutines,
      dismissals: medDismissals,
      petMeds,
    });

    const byArea = {};
    for (const p of photos) byArea[p.body_area] = (byArea[p.body_area] || 0) + 1;

    // Quick Check aggregation: per-check detail of the areas the owner marked "changed"
    // (from the `areas` jsonb, falling back to the flat *_status columns), plus the distinct
    // set of areas flagged across the whole window — used by the "worth discussing" insight.
    const changedAreaSet = new Set();
    const generalCheckItems = generalChecks.map((g) => {
      const areasObj = asObject(g.areas);
      const changedAreas = [];
      for (const key of GC_AREA_KEYS) {
        const status =
          areasObj[key]?.status ??
          (GC_FLAT_STATUS_COL[key] ? g[GC_FLAT_STATUS_COL[key]] : null);
        if (status === "changed") {
          changedAreaSet.add(key);
          changedAreas.push({
            area: key,
            changes: Array.isArray(areasObj[key]?.changes) ? areasObj[key].changes : [],
            notes: areasObj[key]?.notes || null,
          });
        }
      }
      return {
        logged_at: g.logged_at,
        changedAreas,
        notes: g.notes || null,
      };
    });

    // Walk PATTERN a vet cares about (frequency + per-walk durations), additive to the
    // aggregate below. perWeek = walks averaged over the summary window (guard divide-by-zero);
    // items = the most-recent per-walk rows, capped like photoChecks, skipping null-duration ones.
    const windowMs = new Date(t).getTime() - new Date(f).getTime();
    const windowWeeks = windowMs > 0 ? windowMs / (7 * 24 * 60 * 60 * 1000) : 0;
    const walkPerWeek =
      windowWeeks > 0 ? Math.round((walks.length / windowWeeks) * 10) / 10 : 0;

    const summary = {
      range: { from, to },
      pet: { id: pet.id, name: pet.name, breed: pet.breed, species: pet.species, birthday: pet.birthday },
      food: {
        count: food.length,
        lowAppetiteCount: food.filter((r) => isLowAppetite(r.appetite)).length,
        recent: food.slice(0, 7),
      },
      poo: {
        count: poo.length,
        abnormalCount: poo.filter((r) => r.blood || r.mucus || r.straining).length,
      },
      pee: {
        count: pee.length,
        concernCount: pee.filter(
          (r) => r.difficulty_peeing || r.pain_or_crying || r.blood_visible || r.increased_thirst,
        ).length,
      },
      vomit: {
        episodes: vomit.reduce((s, r) => s + (r.number_of_episodes || 1), 0),
        events: vomit.slice(0, 10),
      },
      weight: {
        series: weight.map((r) => ({
          date: (r.logged_at instanceof Date ? r.logged_at.toISOString() : String(r.logged_at)).slice(0, 10),
          weight: Number(r.weight),
          unit: normalizeWeightUnit(r.weight_unit) || "lbs",
        })),
      },
      meds: medsSummary,
      photoChecks: { count: photos.length, byArea, items: photos.slice(0, 24) },
      walks: {
        count: walks.length,
        totalMinutes: walks.reduce((s, r) => s + (r.duration_minutes || 0), 0),
        totalDistance: walks.reduce((s, r) => s + (Number(r.distance) || 0), 0),
        perWeek: walkPerWeek,
        items: walks
          .filter((r) => r.duration_minutes != null)
          .slice(0, 24)
          .map((r) => ({
            start_time: r.start_time,
            duration_minutes: r.duration_minutes,
            distance: r.distance,
          })),
      },
      wellness: { count: wellness.length },
      generalChecks: {
        count: generalChecks.length,
        changedCount: generalCheckItems.reduce((s, g) => s + g.changedAreas.length, 0),
        areasChanged: [...changedAreaSet],
        items: generalCheckItems.slice(0, 10),
      },
      allergies,
      conditions,
      vaccinations,
      // What the owner wrote on meals, walks, stools… (Hoy "Agregar nota", Registrar > Historial): newest first.
      ownerNotes: buildOwnerNotes({ food, walks, poo, pee, vomit, weight, generalChecks }),
      vetNotes: notes,
      disclaimer:
        "PawPi helps you track changes and prepare better conversations with your veterinarian. It does not diagnose or replace professional veterinary care.",
    };

    return Response.json({ summary });
  } catch (error) {
    console.error("[GET /api/vet-record/full-summary] Error:", error.message);
    return Response.json({ error: "Failed to build summary" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
