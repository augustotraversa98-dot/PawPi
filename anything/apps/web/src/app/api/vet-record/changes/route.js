import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { isMissingSchema } from "@/app/api/utils/recordLink";

// GET /api/vet-record/changes?petId=&before=&limit=&type=&action=&q=
// Who added, edited and removed each part of the pet's clinical history (0176, pet_record_changes), newest first.
// Since 0180 an edit also carries what each field was before and after (changedValues) and whether it can be reverted
// (POST /api/vet-record/changes/revert).
// For the pet's owner and its active family members (the people who can read the record). Each entry names the person
// (or "former member" once their account is gone), the vet business, or the shared link that made the change, the kind of
// record and its short label, and which fields changed. `available: false` on a database without
// 0176, so the app can say the history starts later instead of showing an error.

const MAX_LIMIT = 100;
const MISSING_COLUMN = "42703";
const RECORD_TYPES = new Set([
  "allergy", "condition", "surgery", "lab_result", "vet_note", "document", "vaccination", "medication", "medical_profile",
]);
const ACTIONS = new Set(["added", "edited", "removed", "restored"]);
// Kinds of record an edit can be reverted on from the history (app_record_change_revert, 0180). Documents are not: their
// file may be gone.
const REVERTABLE_TYPES = new Set([
  "allergy", "condition", "surgery", "lab_result", "vet_note", "vaccination", "medication", "medical_profile",
]);

// Offered only when every changed field kept its old value (none omitted for length). The database still re-checks, and
// refuses an entry a vet added or a record edited again since.
function isRevertable(r) {
  if (r.action !== "edited" || !REVERTABLE_TYPES.has(r.record_type)) return false;
  const values = r.changed_values;
  const fields = r.changed_fields ?? [];
  if (!values || typeof values !== "object" || fields.length === 0) return false;
  return fields.every((f) => values[f] && Object.prototype.hasOwnProperty.call(values[f], "old"));
}

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const petId = Number(searchParams.get("petId"));
    if (!Number.isInteger(petId) || petId <= 0) {
      return Response.json({ error: "petId is required" }, { status: 400 });
    }
    const beforeRaw = searchParams.get("before");
    const before = beforeRaw == null ? null : Number(beforeRaw);
    if (before != null && (!Number.isInteger(before) || before <= 0)) {
      return Response.json({ error: "before must be an id" }, { status: 400 });
    }
    const limitRaw = Number(searchParams.get("limit") ?? 50);
    const limit = Number.isInteger(limitRaw) ? Math.min(Math.max(limitRaw, 1), MAX_LIMIT) : 50;

    const callerId = await resolveUserId(session.user.id);
    const gate = await resolvePetLogOwner(callerId, petId);
    if (gate.error) {
      return Response.json({ error: gate.error }, { status: gate.status });
    }

    // Search and filters (the list grows long): one kind of record, one kind of change, and words found in the record's
    // label or in what an edit changed (a vet's name, a dose).
    const type = searchParams.get("type");
    if (type != null && !RECORD_TYPES.has(type)) {
      return Response.json({ error: "type is not a kind of record" }, { status: 400 });
    }
    const action = searchParams.get("action");
    if (action != null && !ACTIONS.has(action)) {
      return Response.json({ error: "action is not a kind of change" }, { status: 400 });
    }
    const qRaw = (searchParams.get("q") || "").trim().slice(0, 80);
    const like = qRaw ? `%${qRaw.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;

    // With the old and new values (0180) when the database has them; else without, so a database with 0176 but not 0180
    // still shows the list ("Changed: <fields>") instead of nothing.
    const query = (withValues) => sql`
      SELECT c.id, c.record_type, c.record_id, c.action, c.actor_kind, c.record_label, c.changed_fields, c.created_at,
        ${withValues ? sql`c.changed_values,` : sql`NULL::jsonb AS changed_values,`}
        c.actor_user_id = ${callerId} AS by_me,
        CASE
          WHEN c.actor_user_id IS NOT NULL THEN NULLIF(BTRIM(up.full_name), '')
          ELSE NULL
        END AS actor_name,
        (c.actor_user_id IS NULL AND c.actor_kind IN ('owner', 'family')) AS actor_gone,
        pr.name AS provider_name,
        c.actor_label AS link_author_name
      FROM pet_record_changes c
      LEFT JOIN user_profiles up ON up.id = c.actor_user_id
      LEFT JOIN providers pr ON pr.id = c.actor_provider_id
      WHERE c.pet_id = ${petId}
        AND (${before}::bigint IS NULL OR c.id < ${before}::bigint)
        AND (${type}::text IS NULL OR c.record_type = ${type}::text)
        AND (${action}::text IS NULL OR c.action = ${action}::text)
        AND (
          ${like}::text IS NULL
          OR c.record_label ILIKE ${like}::text
          OR ${withValues ? sql`c.changed_values::text ILIKE ${like}::text` : sql`FALSE`}
        )
      ORDER BY c.id DESC
      LIMIT ${limit + 1}
    `;
    let rows;
    try {
      try {
        rows = await withSavepoint(() => query(true));
      } catch (error) {
        if (error?.code !== MISSING_COLUMN) throw error;
        rows = await withSavepoint(() => query(false));
      }
    } catch (error) {
      if (!isMissingSchema(error)) throw error;
      return Response.json({ available: false, changes: [], nextBefore: null });
    }

    const page = rows.slice(0, limit);
    return Response.json({
      available: true,
      changes: page.map((r) => ({
        id: Number(r.id),
        recordType: r.record_type,
        recordId: r.record_id,
        action: r.action,
        actorKind: r.actor_kind,
        byMe: r.by_me === true,
        actorName: r.actor_name ?? null,
        actorGone: r.actor_gone === true,
        providerName: r.provider_name ?? null,
        linkAuthorName: r.link_author_name ?? null,
        recordLabel: r.record_label ?? null,
        changedFields: r.changed_fields ?? [],
        changedValues: r.changed_values ?? null,
        revertable: isRevertable(r),
        createdAt: r.created_at,
      })),
      nextBefore: rows.length > limit ? Number(page[page.length - 1].id) : null,
    });
  } catch (error) {
    console.error("[Vet Record Changes] Error:", error?.message);
    return Response.json({ error: "Failed to fetch the change history" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
