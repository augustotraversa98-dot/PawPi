import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import {
  assertCareAccess,
  CareAccessError,
  findSectionGrant,
  recordCareAccess,
  RECORD_SECTIONS,
} from "@/app/api/utils/careAccess";
import { presentVetNote } from "@/app/api/utils/recordLink";
import { forBusiness } from "@/app/api/utils/sharedWrites";
import { withRequestContext } from "@/app/api/utils/requestContext";

// GET /api/providers/[id]/pets/[petId]/record — provider staff read a pet's
// shared medical record. Ticket 8 (docs/provider-design.md §4 item 8).
//
// Two kinds of grant open this route, both through utils/careAccess, which also
// writes the one audit row. This route does NOT call requireProviderRole.
//
//   • A `medical_read` grant (assertCareAccess): the medical profile, vet notes
//     and vaccinations, with `sharedSections: null`.
//   • A grant by section (findSectionGrant, docs/vet-sharing-design.md): only the
//     sections the owner chose, listed in `sharedSections`; everything else is
//     empty. `editSections` lists those the owner lets this business add to
//     (empty = view only), and a note it added is marked `editable` while it may
//     still add notes.
//
// A revoked, expired or missing grant is a 403 on the very next request, with no
// extra wiring.
//
// Returns record data only — no social/feed data. DB is porsager's
// tagged-template `sql` (SCHEMA_NOTES "neon→porsager"): every query is a tagged
// template; params bind via `${}`.

// The record as a grant by section sees it. Only the granted sections are queried.
// The medical profile, emergency contact and insurance share one table, so they are
// read through app_shared_medical_profile, which returns only the granted columns
// (never a direct select on that table).
async function readSharedRecord(petId, providerId, grantedSections, editSections) {
  const sharedSections = RECORD_SECTIONS.filter((s) =>
    grantedSections.includes(s),
  );
  const has = (section) => sharedSections.includes(section);

  // The granted sections are read together: each statement goes out without waiting for the one before
  // (Historias clínicas speed, Dec 2026).
  const [medicalProfileRows, notes, vaccinations, documents, photoChecks, labResults, cycles] = await Promise.all([
    has("profile") || has("emergency_contact") || has("insurance")
      ? sql`
          SELECT * FROM app_shared_medical_profile(${petId}::int, ${providerId}::int)
        `
      : [],
    has("vet_notes")
      ? sql`
        SELECT * FROM vet_notes
        WHERE pet_id = ${petId}
        ORDER BY note_date DESC, created_at DESC
      `
      : [],
    has("vaccines")
      ? sql`
        SELECT * FROM pet_vaccinations
        WHERE pet_id = ${petId} AND deleted_at IS NULL
        ORDER BY date_given DESC NULLS LAST, created_at DESC
      `
      : [],
    has("files")
      ? sql`
        SELECT * FROM vet_documents
        WHERE pet_id = ${petId}
        ORDER BY document_date DESC NULLS LAST, created_at DESC
      `
      : [],
    has("photos")
      ? sql`
        SELECT * FROM health_photo_checks
        WHERE pet_id = ${petId}
        ORDER BY created_at DESC
      `
      : [],
    has("lab_results")
      ? sql`
        SELECT * FROM pet_lab_results
        WHERE pet_id = ${petId}
        ORDER BY test_date DESC, created_at DESC
      `
      : [],
    // View only — notes attached below, same shape as the owner's own GET /api/health/reproductive-cycles.
    has("reproductive_cycles")
      ? sql`
        SELECT * FROM pet_reproductive_cycles
        WHERE pet_id = ${petId}
        ORDER BY start_date DESC
      `
      : [],
  ]);

  const cycleIds = cycles.map((c) => c.id);
  const notesByCycle = new Map(cycleIds.map((id) => [id, []]));
  if (cycleIds.length > 0) {
    const cycleNotes = await sql`
      SELECT * FROM pet_reproductive_cycle_notes
      WHERE cycle_id = ANY (${cycleIds})
      ORDER BY created_at ASC
    `;
    for (const note of cycleNotes) notesByCycle.get(note.cycle_id)?.push(note);
  }

  return {
    sharedSections,
    editSections: sharedSections.filter((s) => editSections.includes(s)),
    medical_profile: medicalProfileRows[0] ?? null,
    notes: markEditable(notes, providerId, editSections.includes("vet_notes")),
    vaccinations: vaccinations.map(forBusiness),
    documents: documents.map(forBusiness),
    photo_checks: photoChecks,
    lab_results: labResults.map(forBusiness),
    reproductive_cycles: cycles.map((c) => ({ ...c, notes: notesByCycle.get(c.id) || [] })),
  };
}

// A business corrects only the notes it added, while it may still add notes.
function markEditable(notes, providerId, mayAddNotes) {
  return notes.map((note) => ({
    ...presentVetNote(note),
    editable: mayAddNotes && String(note.added_by_provider_id) === String(providerId),
  }));
}

async function GET(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const providerId = params.id;
    const petId = params.petId;

    const staffUserId = await resolveUserId(session.user.id);
    if (staffUserId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    // Gate 1: active staff + active grant covering medical_read. Throws
    // CareAccessError(403) on any denial and writes the audit row on success.
    let readGrant;
    try {
      readGrant = await assertCareAccess(petId, providerId, "medical_read", {
        staffUserId,
        action: "read",
        resource: "medical_record",
      });
    } catch (e) {
      if (!(e instanceof CareAccessError)) throw e;
      // Gate 2: a grant by section. Neither → the denial above stands.
      const grant = await findSectionGrant(petId, providerId, staffUserId);
      if (!grant) throw e;
      await recordCareAccess(grant.id, staffUserId, "read", "medical_record");
      return Response.json(
        await readSharedRecord(petId, providerId, grant.sections, grant.edit_sections ?? []),
      );
    }

    // Read together: each statement goes out without waiting for the one before.
    const [medicalProfileRows, notes, vaccinations] = await Promise.all([
      sql`
        SELECT * FROM pet_medical_profiles
        WHERE pet_id = ${petId} AND deleted_at IS NULL
        LIMIT 1
      `,
      sql`
        SELECT * FROM vet_notes
        WHERE pet_id = ${petId}
        ORDER BY note_date DESC, created_at DESC
      `,
      sql`
        SELECT * FROM pet_vaccinations
        WHERE pet_id = ${petId} AND deleted_at IS NULL
        ORDER BY date_given DESC NULLS LAST, created_at DESC
      `,
    ]);

    return Response.json({
      medical_profile: medicalProfileRows[0] ?? null,
      notes: markEditable(notes, providerId, !!readGrant?.scopes?.includes("medical_write")),
      vaccinations: vaccinations.map(forBusiness),
      sharedSections: null,
    });
  } catch (e) {
    if (e instanceof CareAccessError) {
      return Response.json({ error: e.message }, { status: e.status ?? 403 });
    }
    console.error(
      "[GET /api/providers/[id]/pets/[petId]/record] Error:",
      e?.message,
    );
    return Response.json(
      { error: "Failed to load medical record" },
      { status: 500 },
    );
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
