import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { isMissingSchema } from "@/app/api/utils/recordLink";

// GET /api/vet-record/changes?petId=&before=&limit=
// Who added, edited and removed each part of the pet's clinical history (0176, pet_record_changes), newest first.
// For the pet's owner and its active family members (the people who can read the record). Each entry names the person
// (or "former member" once their account is gone), the vet business, or the shared link that made the change, the kind of
// record and its short label, and which fields changed (never their values). `available: false` on a database without
// 0176, so the app can say the history starts later instead of showing an error.

const MAX_LIMIT = 100;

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

    let rows;
    try {
      rows = await withSavepoint(
        () => sql`
          SELECT c.id, c.record_type, c.record_id, c.action, c.actor_kind, c.record_label, c.changed_fields, c.created_at,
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
          ORDER BY c.id DESC
          LIMIT ${limit + 1}
        `,
      );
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
