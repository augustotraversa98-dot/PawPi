// Edit or clear the note on a meal or walk already logged (Health > Today "Done today": "I want to add a comment on the
// dinner, or on a walk"). The same shape as the dose notes (medical-care-logs PATCH, PR #1090), for a log table whose
// note is its own `notes` column: one note per meal / walk, so "Agregar nota" writes it, "Editar" changes it and
// "Eliminar" clears it. The meal or walk itself is never removed here.
//
// Owner or family only (resolvePetLogOwner without the caregiver path): a caregiver may only INSERT logs (0139), so the
// gate refuses them with a clean 403 instead of an RLS no-op. No migration: 0049's family policies already allow UPDATE.

import { auth } from "@/auth";
import sql from "./sql";
import { resolvePetLogOwner } from "./petLogAccess";

export const MAX_NOTE_LENGTH = 2000;

/**
 * PATCH ?id= with { notes }: a string sets the note, null / "" clears it.
 * `table` picks one of the fixed queries below (never interpolated as an identifier).
 */
export async function patchLogNote(request, table) {
  const queries = QUERIES[table];
  if (!queries) throw new Error(`patchLogNote: unknown table ${table}`);

  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const userProfiles = await sql`
    SELECT id FROM user_profiles WHERE auth_user_id = ${session.user.id}
  `;
  if (userProfiles.length === 0) {
    return Response.json({ error: "User profile not found" }, { status: 404 });
  }
  const callerId = userProfiles[0].id;

  const id = new URL(request.url).searchParams.get("id");
  if (!id || !/^\d{1,18}$/.test(id)) {
    return Response.json({ error: "id is required" }, { status: 400 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const raw = body?.notes;
  if (raw != null && typeof raw !== "string") {
    return Response.json({ error: "notes must be text" }, { status: 400 });
  }
  const notes = typeof raw === "string" && raw.trim() ? raw.trim() : null;
  if (notes && notes.length > MAX_NOTE_LENGTH) {
    return Response.json({ error: "Note is too long" }, { status: 400 });
  }

  const [log] = await queries.load(id);
  if (!log) return Response.json({ error: "Log not found" }, { status: 404 });

  const access = await resolvePetLogOwner(callerId, log.pet_id, { logTable: table });
  if (access.error) {
    return Response.json(
      { error: access.error, ...(access.code ? { code: access.code } : {}) },
      { status: access.status },
    );
  }
  if (String(log.owner_user_id) !== String(access.ownerUserId)) {
    return Response.json({ error: "Log not found" }, { status: 404 });
  }

  const [updated] = await queries.update(log.id, log.owner_user_id, notes);
  if (!updated) return Response.json({ error: "Log not found" }, { status: 404 });
  return Response.json({ log: updated }, { status: 200 });
}

const QUERIES = {
  health_food_logs: {
    load: (id) => sql`SELECT id, pet_id, owner_user_id FROM health_food_logs WHERE id = ${id} LIMIT 1`,
    update: (id, owner, notes) => sql`
      UPDATE health_food_logs SET notes = ${notes}, updated_at = now()
      WHERE id = ${id} AND owner_user_id = ${owner}
      RETURNING *
    `,
  },
  health_walk_logs: {
    load: (id) => sql`SELECT id, pet_id, owner_user_id FROM health_walk_logs WHERE id = ${id} LIMIT 1`,
    update: (id, owner, notes) => sql`
      UPDATE health_walk_logs SET notes = ${notes}, updated_at = now()
      WHERE id = ${id} AND owner_user_id = ${owner}
      RETURNING *
    `,
  },
};
