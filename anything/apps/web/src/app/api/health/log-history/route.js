// Registrar > Historial: every log of one dog in the last N days, newest first, so the owner can find an entry again,
// add or fix its note, or delete it when it was logged by mistake (Tats, Dec 2026: "everything that is logged, for the
// owner to find it easy and adjust it, add notes"). Meds live in the medical record (dose history, #1091) and photos in
// Photo History, so they are not repeated here.
//
// GET    ?petId=&days=30   → { entries: [{ type, id, at, notes, data }], canEdit }
// PATCH  ?type=&id=  { notes }  → set / clear the entry's note
// PATCH  ?type=&id=  { fields } → correct the entry itself (time, meal, minutes, weight…; utils/logEdit). The database
//                                 stamps "last edited" (0208), which GET returns as `editedAt`.
// DELETE ?type=&id=            → delete the entry
// Reading follows the log routes (owner or anyone the dog is shared with); changing is owner or family (utils/logNote).

import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolvePetLogOwner, isPetIdLike } from "@/app/api/utils/petLogAccess";
import { patchLogNote, deleteLog } from "@/app/api/utils/logNote";
import { patchLogFields } from "@/app/api/utils/logEdit";
import { loadHistoryEntries, toEntry } from "@/app/api/utils/logHistoryEntries";
import { profileRowsFor } from "@/app/api/utils/currentUser";

export { toEntry };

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

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const userProfiles = await profileRowsFor(session.user.id);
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

    const entries = await loadHistoryEntries(petId, owner, since);

    // Owner or family may change entries; a caregiver (or a viewer) only reads. The owner is already known from the
    // row above, so only a non-owner pays the extra access lookup.
    const canEdit = String(owner) === String(callerId) || !(await resolvePetLogOwner(callerId, petId)).error;
    return Response.json({ entries, days, canEdit }, { status: 200 });
  } catch (error) {
    console.error("[health/log-history] Error fetching history:", error);
    return Response.json({ error: "Failed to fetch history" }, { status: 500 });
  }
}

function typeFor(request) {
  const type = new URL(request.url).searchParams.get("type");
  return Object.prototype.hasOwnProperty.call(HISTORY_TABLES, type) ? type : null;
}

function tableFor(request) {
  const type = typeFor(request);
  return type ? HISTORY_TABLES[type] : null;
}

async function PATCH(request) {
  try {
    const type = typeFor(request);
    if (!type) return Response.json({ error: "Unknown log type" }, { status: 400 });
    // { fields } corrects the entry; anything else is the note (the shape installed builds send).
    let body = null;
    try {
      body = await request.clone().json();
    } catch {
      // patchLogNote answers the invalid body
    }
    if (body && typeof body === "object" && "fields" in body) {
      const res = await patchLogFields(request, type, HISTORY_TABLES[type]);
      if (!res.ok) return res;
      const { log } = await res.json();
      return Response.json({ entry: toEntry(type, log) }, { status: 200 });
    }
    return await patchLogNote(request, HISTORY_TABLES[type]);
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
