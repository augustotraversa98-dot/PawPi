import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { isMissingSchema } from "@/app/api/utils/recordLink";

// POST /api/vet-record/changes/revert { changeId }
// Puts back what one edit of the pet's clinical history changed (0180, app_record_change_revert). For the people who may
// edit the record (the pet's owner and its active family members, the same gate as the edit routes). The database does
// the work under the caller's own RLS and refuses, changing nothing, when the record is gone, a vet added it, or it was
// edited again since; each refusal comes back as a 409 with a code the app turns into a plain sentence. The revert is
// itself logged as a new edit, so the history stays complete.

const REFUSALS = {
  not_revertable: 409,
  record_gone: 409,
  vet_entry: 409,
  changed_since: 409,
  not_found: 404,
};

async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json().catch(() => null);
    const changeId = Number(body?.changeId);
    if (!Number.isInteger(changeId) || changeId <= 0) {
      return Response.json({ error: "changeId is required" }, { status: 400 });
    }

    const callerId = await resolveUserId(session.user.id);
    let change;
    try {
      [change] = await withSavepoint(() => sql`SELECT pet_id FROM pet_record_changes WHERE id = ${changeId}`);
    } catch (error) {
      if (!isMissingSchema(error)) throw error;
      return Response.json({ error: "Not available yet", code: "unavailable" }, { status: 409 });
    }
    if (!change) {
      return Response.json({ error: "Change not found", code: "not_found" }, { status: 404 });
    }
    const gate = await resolvePetLogOwner(callerId, change.pet_id);
    if (gate.error) {
      return Response.json({ error: gate.error }, { status: gate.status });
    }

    let result;
    try {
      [result] = await withSavepoint(() => sql`SELECT app_record_change_revert(${changeId}::bigint) AS result`);
    } catch (error) {
      // 42883: the function is missing (0180 not applied yet).
      if (!isMissingSchema(error) && error?.code !== "42883") throw error;
      return Response.json({ error: "Not available yet", code: "unavailable" }, { status: 409 });
    }
    const outcome = result?.result;
    if (outcome === "reverted") {
      return Response.json({ ok: true });
    }
    return Response.json(
      { error: "The change was not reverted", code: outcome || "not_revertable" },
      { status: REFUSALS[outcome] || 409 },
    );
  } catch (error) {
    console.error("[Vet Record Changes revert] Error:", error?.message);
    return Response.json({ error: "Failed to revert the change" }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
