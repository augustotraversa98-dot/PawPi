import sql from "@/app/api/utils/sql";
import { resolvePetLogOwner, policyExists } from "@/app/api/utils/petLogAccess";
import { jsonbWriteValue } from "@/app/api/utils/jsonb";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { recordBusinessEvent } from "@/lib/telemetry/business";
import { withLoggedByNames } from "@/app/api/utils/loggedBy";

// POST - Save a medical care log entry (mark as given / completed / issue reported)
async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userProfiles = await sql`
      SELECT id FROM user_profiles WHERE auth_user_id = ${session.user.id}
    `;
    if (userProfiles.length === 0) {
      return Response.json(
        { error: "User profile not found" },
        { status: 404 },
      );
    }
    const ownerUserId = userProfiles[0].id;

    const body = await request.json();
    const {
      petId,
      routineId,
      medicalCareItemId,
      careType,
      name,
      dose,
      givenAt,
      status,
      notes,
      reactionOrIssue,
    } = body;

    if (!petId) {
      return Response.json({ error: "petId is required" }, { status: 400 });
    }
    if (!status) {
      return Response.json({ error: "status is required" }, { status: 400 });
    }

    // Owner OR an active grantee may log (family: everything; caregiver: logs only — owner decision 2, 2026-11-23).
    // The row is anchored to the pet's OWNER so it stays visible to the household.
    const access = await resolvePetLogOwner(ownerUserId, petId, { allowCaregiver: true, logTable: "health_medical_care_logs" });
    if (access.error) {
      return Response.json(
        { error: access.error, ...(access.code ? { code: access.code } : {}) },
        { status: access.status },
      );
    }
    // A vaccine administered through a medical-care log is ALSO written to pet_vaccinations (below). That is the vaccine record, so it
    // is OWNER or FAMILY (co-owner) only (owner decision 2, PR3b): a caregiver can log/complete other care but not record a vaccine.
    // A family member additionally needs pet_vaccinations_family_all (0141) - absent => friendly 403, never a mid-statement RLS 500.
    if (!access.isOwner && careType === "vaccine" && ["given", "completed"].includes(status)) {
      if (access.role !== "family") {
        return Response.json(
          { error: "Only the pet's owner or family can record a vaccine.", code: "vaccine_family_only" },
          { status: 403 },
        );
      }
      if (!(await policyExists("pet_vaccinations", "pet_vaccinations_family_all"))) {
        return Response.json(
          { error: "Recording a vaccine isn't available for family members yet.", code: "family_write_unavailable" },
          { status: 403 },
        );
      }
    }

    // Write-through to pet_vaccinations (the vaccination-history SSOT) is part of
    // the SAME statement as the medical-care log, so the two can never diverge: a
    // single CTE inserts the log, then — ONLY when that log is an ADMINISTERED
    // vaccine — inserts the matching vaccination row linked by
    // source_medical_care_log_id. The log row is still returned unchanged, so the
    // reminder engine (which resolves off health_medical_care_logs) is untouched.
    //
    // Administered set = status in ('given','completed'): the vaccine routine flow
    // emits 'completed' (mobile reminderLogFlow.js vaccine branch — both
    // "add vet record" and "Mark completed"); 'given' is the generic medical-care
    // administered status. A skipped / 'issue_reported' completion is NOT
    // administered → the WHERE filters it out and no vaccination row is written
    // (any reaction stays on the medical-care log). For a non-vaccine log the
    // SELECT matches nothing, so only the log is inserted. given_at::date→date_given
    // (given_at is intentionally backdated to the scheduled day — kept as-is);
    // expires_on/lot/administered_by_provider_id stay null (not captured by the
    // routine flow). ON CONFLICT DO NOTHING keeps the write-through idempotent on
    // the source-log link.
    const result = await sql`
      WITH new_log AS (
        INSERT INTO health_medical_care_logs (
          pet_id,
          owner_user_id,
          routine_id,
          medical_care_item_id,
          care_type,
          name,
          dose,
          given_at,
          status,
          notes,
          reaction_or_issue
        ) VALUES (
          ${petId},
          ${access.ownerUserId},
          ${routineId || null},
          ${medicalCareItemId || null},
          ${careType || null},
          ${name || null},
          ${dose || null},
          ${givenAt || new Date().toISOString()},
          ${status},
          ${notes || null},
          ${reactionOrIssue ? sql.json(jsonbWriteValue(reactionOrIssue)) : null}
        )
        RETURNING *
      ), new_vaccination AS (
        INSERT INTO pet_vaccinations (
          pet_id, owner_user_id, name, date_given, source, source_medical_care_log_id
        )
        SELECT
          pet_id,
          owner_user_id,
          COALESCE(name, 'Vaccine'),
          given_at::date,
          'owner',
          id
        FROM new_log
        WHERE care_type = 'vaccine' AND status IN ('given', 'completed')
        ON CONFLICT (source_medical_care_log_id)
          WHERE source_medical_care_log_id IS NOT NULL
          DO NOTHING
        RETURNING id
      )
      SELECT new_log.*, (SELECT species FROM pets WHERE pets.id = new_log.pet_id) AS pet_species FROM new_log
    `;

    recordBusinessEvent("health_log_created", "ok", "none", result[0]?.pet_species);
    return Response.json({ log: result[0] }, { status: 201 });
  } catch (error) {
    console.error("[health/medical-care-logs] Error creating log:", error);
    return Response.json(
      { error: "Failed to create medical care log" },
      { status: 500 },
    );
  }
}

// GET - Fetch medical care logs for a pet (history)
async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userProfiles = await sql`
      SELECT id FROM user_profiles WHERE auth_user_id = ${session.user.id}
    `;
    if (userProfiles.length === 0) {
      return Response.json(
        { error: "User profile not found" },
        { status: 404 },
      );
    }
    const ownerUserId = userProfiles[0].id;

    const { searchParams } = new URL(request.url);
    const petId = searchParams.get("petId");
    const limit = parseInt(searchParams.get("limit") || "50");
    // (AUDIT A-30) Optional lower time bound for the overdue derivation.
    const since = searchParams.get("since");
    const sinceClause = since ? sql`AND given_at >= ${since}` : sql``;
    // Optional: one routine care item's full history (its doses + follow-up notes) for the medical record.
    const routineId = parseInt(searchParams.get("routineId") || "", 10);
    const itemId = searchParams.get("itemId");
    const itemClause = Number.isInteger(routineId)
      ? itemId
        ? sql`AND routine_id = ${routineId} AND medical_care_item_id = ${itemId}`
        : sql`AND routine_id = ${routineId}`
      : sql``;

    // Every routine care item this pet ever had a dose of, from the logs themselves (Tats, Dec 2026: "if the user deletes
    // a routine because it is no longer relevant (antibiotics) it must remain in the clinical history: it took antibiotics
    // from X to Z"). Deleting a routine, or removing one item from it, never touches its logs, so this list keeps the
    // treatment in the record with its first and last dose. Follow-up notes are not doses; vaccines have their own record.
    if (petId && searchParams.get("items") === "1") {
      const items = await sql`
        SELECT routine_id, medical_care_item_id,
               (ARRAY_AGG(name ORDER BY given_at DESC) FILTER (WHERE name IS NOT NULL))[1] AS name,
               (ARRAY_AGG(care_type ORDER BY given_at DESC) FILTER (WHERE care_type IS NOT NULL))[1] AS care_type,
               (ARRAY_AGG(dose ORDER BY given_at DESC) FILTER (WHERE dose IS NOT NULL))[1] AS dose,
               MIN(given_at) AS first_at, MAX(given_at) AS last_at, COUNT(*)::int AS doses
        FROM health_medical_care_logs
        WHERE pet_id = ${petId} AND owner_user_id = (SELECT p.owner_user_id FROM pets p WHERE p.id = ${petId} AND (p.owner_user_id = ${ownerUserId} OR app_user_has_pet_access(p.id)))
          AND routine_id IS NOT NULL AND medical_care_item_id IS NOT NULL
          AND status <> ${FOLLOW_UP_STATUS}
          AND (care_type IS NULL OR care_type <> 'vaccine')
        GROUP BY routine_id, medical_care_item_id
        ORDER BY MAX(given_at) DESC
        LIMIT 200
      `;
      return Response.json({ items }, { status: 200 });
    }

    let logs;
    if (petId) {
      logs = await sql`
        SELECT * FROM health_medical_care_logs
        WHERE pet_id = ${petId} AND owner_user_id = (SELECT p.owner_user_id FROM pets p WHERE p.id = ${petId} AND (p.owner_user_id = ${ownerUserId} OR app_user_has_pet_access(p.id)))
          ${sinceClause}
          ${itemClause}
        ORDER BY given_at DESC
        LIMIT ${limit}
      `;
    } else {
      logs = await sql`
        SELECT * FROM health_medical_care_logs
        WHERE owner_user_id = ${ownerUserId}
          ${sinceClause}
        ORDER BY given_at DESC
        LIMIT ${limit}
      `;
    }

    return Response.json({ logs: await withLoggedByNames(logs) }, { status: 200 });
  } catch (error) {
    console.error("[health/medical-care-logs] Error fetching logs:", error);
    return Response.json(
      { error: "Failed to fetch medical care logs" },
      { status: 500 },
    );
  }
}

// A note on a dose (TestFlight build 43: "I cannot edit that note or delete it", so notes piled up). The note lives either on the
// dose row itself (given / issue_reported, written with the dose) or on a FOLLOW-UP row (status 'follow_up', "Add a note" later).
// Editing changes only notes + the reaction; deleting removes a follow-up row, and on a dose row only CLEARS its note (the dose
// itself, and any vaccination written through from it, is never removed here). Owner or family only: a caregiver appends
// (0139, no UPDATE/DELETE policy), so the gate refuses them with a clean 403 instead of an RLS no-op.
const FOLLOW_UP_STATUS = "follow_up";
const MAX_NOTE_LENGTH = 2000;

async function loadEditableNoteLog(request) {
  const session = await auth();
  if (!session?.user?.id) return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  const userProfiles = await sql`
    SELECT id FROM user_profiles WHERE auth_user_id = ${session.user.id}
  `;
  if (userProfiles.length === 0) {
    return { response: Response.json({ error: "User profile not found" }, { status: 404 }) };
  }
  const callerId = userProfiles[0].id;
  const id = new URL(request.url).searchParams.get("id");
  if (!id || !/^\d{1,18}$/.test(id)) {
    return { response: Response.json({ error: "id is required" }, { status: 400 }) };
  }
  const [log] = await sql`
    SELECT id, pet_id, owner_user_id, status, care_type, reaction_or_issue FROM health_medical_care_logs WHERE id = ${id} LIMIT 1
  `;
  if (!log) return { response: Response.json({ error: "Note not found" }, { status: 404 }) };
  const access = await resolvePetLogOwner(callerId, log.pet_id, { logTable: "health_medical_care_logs" });
  if (access.error) {
    return {
      response: Response.json(
        { error: access.error, ...(access.code ? { code: access.code } : {}) },
        { status: access.status },
      ),
    };
  }
  if (String(log.owner_user_id) !== String(access.ownerUserId)) {
    return { response: Response.json({ error: "Note not found" }, { status: 404 }) };
  }
  return { log, access };
}

/** Pure: reaction_or_issue with the reaction set ('yes' | 'no'), keeping what else the row recorded (given, followUp). */
function withReaction(existing, reaction) {
  const base = existing && typeof existing === "object" && !Array.isArray(existing) ? existing : {};
  return { ...base, reaction: reaction === "yes" ? "yes" : "no" };
}

// A dose logged wrong can be corrected later from the clinical history (Tats, Dec 2026: "or even change the status if they
// did it wrong"): given, something off, or skipped. Only a dose row changes (a follow-up is a note, not a dose), and never a
// vaccine (its log is written through to pet_vaccinations). The notes on the dose stay as they are.
const EDITABLE_DOSE_STATUSES = new Set(["given", "issue_reported", "skipped"]);

async function patchDoseStatus(log, status) {
  if (!EDITABLE_DOSE_STATUSES.has(status)) {
    return Response.json({ error: "status must be given, issue_reported or skipped" }, { status: 400 });
  }
  if (log.status === FOLLOW_UP_STATUS) {
    return Response.json({ error: "A note has no status", code: "note_status" }, { status: 400 });
  }
  if (log.care_type === "vaccine") {
    return Response.json({ error: "A vaccine is changed in the vaccine record", code: "vaccine_status" }, { status: 409 });
  }
  const [updated] = await sql`
    UPDATE health_medical_care_logs
    SET status = ${status}, updated_at = NOW()
    WHERE id = ${log.id} AND owner_user_id = ${log.owner_user_id} AND status <> ${FOLLOW_UP_STATUS}
    RETURNING *
  `;
  if (!updated) return Response.json({ error: "Dose not found" }, { status: 404 });
  return Response.json({ log: updated }, { status: 200 });
}

// PATCH ?id= - edit a note: { notes, reaction }, or correct a dose's status: { status }
async function PATCH(request) {
  try {
    const loaded = await loadEditableNoteLog(request);
    if (loaded.response) return loaded.response;
    const { log } = loaded;
    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    if (body && Object.prototype.hasOwnProperty.call(body, "status")) {
      return await patchDoseStatus(log, body.status);
    }
    const raw = body?.notes;
    if (raw != null && typeof raw !== "string") {
      return Response.json({ error: "notes must be text" }, { status: 400 });
    }
    const notes = typeof raw === "string" && raw.trim() ? raw.trim() : null;
    if (notes && notes.length > MAX_NOTE_LENGTH) {
      return Response.json({ error: "Note is too long" }, { status: 400 });
    }
    const reaction = body?.reaction === "yes" ? "yes" : "no";
    // A follow-up row is only a note: with no text and no reaction left it says nothing, so that is a delete, not an edit.
    if (log.status === FOLLOW_UP_STATUS && !notes && reaction !== "yes") {
      return Response.json({ error: "A note needs text or a reaction. Delete it instead." }, { status: 400 });
    }
    const [updated] = await sql`
      UPDATE health_medical_care_logs
      SET notes = ${notes},
          reaction_or_issue = ${sql.json(jsonbWriteValue(withReaction(log.reaction_or_issue, reaction)))}
      WHERE id = ${log.id} AND owner_user_id = ${log.owner_user_id}
      RETURNING *
    `;
    if (!updated) return Response.json({ error: "Note not found" }, { status: 404 });
    return Response.json({ log: updated }, { status: 200 });
  } catch (error) {
    console.error("[health/medical-care-logs] Error editing note:", error);
    return Response.json({ error: "Failed to edit note" }, { status: 500 });
  }
}

// DELETE ?id= - delete a note (a follow-up row goes; a dose row keeps the dose and loses only its note)
async function DELETE(request) {
  try {
    const loaded = await loadEditableNoteLog(request);
    if (loaded.response) return loaded.response;
    const { log } = loaded;
    if (log.status === FOLLOW_UP_STATUS) {
      const deleted = await sql`
        DELETE FROM health_medical_care_logs
        WHERE id = ${log.id} AND owner_user_id = ${log.owner_user_id} AND status = ${FOLLOW_UP_STATUS}
        RETURNING id
      `;
      if (deleted.length === 0) return Response.json({ error: "Note not found" }, { status: 404 });
      return Response.json({ ok: true, deleted: true });
    }
    const base = log.reaction_or_issue && typeof log.reaction_or_issue === "object" ? { ...log.reaction_or_issue } : null;
    if (base) delete base.reaction;
    const cleared = await sql`
      UPDATE health_medical_care_logs
      SET notes = NULL,
          reaction_or_issue = ${base && Object.keys(base).length ? sql.json(jsonbWriteValue(base)) : null}
      WHERE id = ${log.id} AND owner_user_id = ${log.owner_user_id}
      RETURNING id
    `;
    if (cleared.length === 0) return Response.json({ error: "Note not found" }, { status: 404 });
    return Response.json({ ok: true, deleted: false });
  } catch (error) {
    console.error("[health/medical-care-logs] Error deleting note:", error);
    return Response.json({ error: "Failed to delete note" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedPOST = withRequestContext(POST);
const wrappedGET = withRequestContext(GET);
const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedPOST as POST, wrappedGET as GET, wrappedPATCH as PATCH, wrappedDELETE as DELETE };
