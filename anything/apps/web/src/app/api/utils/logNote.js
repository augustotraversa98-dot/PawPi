// Notes on a health log, and deleting one logged by mistake (Health > Today "Done today", and Registrar > Historial).
// Tats, Dec 2026: "a comment on the dinner, or on a walk", then "everything that is logged, easy to find and adjust,
// with notes". Same shape as the dose notes (medical-care-logs PATCH, PR #1090), for a log whose note is its own `notes`
// column: one note per entry, so "Agregar nota" writes it, "Editar" changes it, "Eliminar" clears it (PATCH). Removing
// the entry itself is a separate DELETE that the app confirms first.
//
// Owner or family only (resolvePetLogOwner without the caregiver path): a caregiver may only INSERT logs (0139), so the
// gate refuses them with a clean 403 instead of an RLS no-op. No migration: 0049's family policies allow UPDATE/DELETE.

import { auth } from "@/auth";
import sql from "./sql";
import { resolvePetLogOwner } from "./petLogAccess";
import { profileRowsFor } from "./currentUser";

export const MAX_NOTE_LENGTH = 2000;

export const NOTE_TABLES = [
  "health_food_logs",
  "health_walk_logs",
  "health_poo_logs",
  "health_pee_logs",
  "health_vomit_logs",
  "health_weight_logs",
  "health_mobility_logs",
  "health_general_checks",
];

export async function callerAndId(request) {
  const session = await auth();
  if (!session?.user?.id) return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  const userProfiles = await profileRowsFor(session.user.id);
  if (userProfiles.length === 0) {
    return { response: Response.json({ error: "User profile not found" }, { status: 404 }) };
  }
  const id = new URL(request.url).searchParams.get("id");
  if (!id || !/^\d{1,10}$/.test(id)) {
    return { response: Response.json({ error: "id is required" }, { status: 400 }) };
  }
  return { callerId: userProfiles[0].id, id };
}

// The log, if the caller may change it (owner or family of its dog, same household anchor); else a Response.
export async function loadEditable(queries, table, callerId, id) {
  const [log] = await queries.load(id);
  if (!log) return { response: Response.json({ error: "Log not found" }, { status: 404 }) };
  const access = await resolvePetLogOwner(callerId, log.pet_id, { logTable: table });
  if (access.error) {
    return {
      response: Response.json(
        { error: access.error, ...(access.code ? { code: access.code } : {}) },
        { status: access.status },
      ),
    };
  }
  if (String(log.owner_user_id) !== String(access.ownerUserId)) {
    return { response: Response.json({ error: "Log not found" }, { status: 404 }) };
  }
  return { log };
}

/**
 * PATCH ?id= with { notes }: a string sets the note, null / "" clears it.
 * `table` picks one of the fixed queries below (never interpolated as an identifier).
 */
export async function patchLogNote(request, table) {
  const queries = QUERIES[table];
  if (!queries) throw new Error(`patchLogNote: unknown table ${table}`);
  const who = await callerAndId(request);
  if (who.response) return who.response;
  const { callerId, id } = who;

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

  const loaded = await loadEditable(queries, table, callerId, id);
  if (loaded.response) return loaded.response;
  const { log } = loaded;

  const [updated] = await queries.update(log.id, log.owner_user_id, notes);
  if (!updated) return Response.json({ error: "Log not found" }, { status: 404 });
  return Response.json({ log: updated }, { status: 200 });
}

/** DELETE ?id=: remove a log entered by mistake (Registrar > Historial). Owner or family; the app asks first. */
export async function deleteLog(request, table) {
  const queries = QUERIES[table];
  if (!queries) throw new Error(`deleteLog: unknown table ${table}`);
  const who = await callerAndId(request);
  if (who.response) return who.response;
  const loaded = await loadEditable(queries, table, who.callerId, who.id);
  if (loaded.response) return loaded.response;
  const { log } = loaded;
  const deleted = await queries.remove(log.id, log.owner_user_id);
  if (deleted.length === 0) return Response.json({ error: "Log not found" }, { status: 404 });
  return Response.json({ ok: true });
}

// One fixed query per table (an identifier is never interpolated from the request).
const QUERIES = {
  health_food_logs: {
    load: (id) => sql`SELECT id, pet_id, owner_user_id FROM health_food_logs WHERE id = ${id} LIMIT 1`,
    update: (id, owner, notes) => sql`
      UPDATE health_food_logs SET notes = ${notes}, updated_at = now()
      WHERE id = ${id} AND owner_user_id = ${owner}
      RETURNING *
    `,
    remove: (id, owner) => sql`DELETE FROM health_food_logs WHERE id = ${id} AND owner_user_id = ${owner} RETURNING id`,
  },
  health_walk_logs: {
    load: (id) => sql`SELECT id, pet_id, owner_user_id FROM health_walk_logs WHERE id = ${id} LIMIT 1`,
    update: (id, owner, notes) => sql`
      UPDATE health_walk_logs SET notes = ${notes}, updated_at = now()
      WHERE id = ${id} AND owner_user_id = ${owner}
      RETURNING *
    `,
    remove: (id, owner) => sql`DELETE FROM health_walk_logs WHERE id = ${id} AND owner_user_id = ${owner} RETURNING id`,
  },
  health_poo_logs: {
    load: (id) => sql`SELECT id, pet_id, owner_user_id FROM health_poo_logs WHERE id = ${id} LIMIT 1`,
    update: (id, owner, notes) => sql`
      UPDATE health_poo_logs SET notes = ${notes}, updated_at = now()
      WHERE id = ${id} AND owner_user_id = ${owner}
      RETURNING *
    `,
    remove: (id, owner) => sql`DELETE FROM health_poo_logs WHERE id = ${id} AND owner_user_id = ${owner} RETURNING id`,
  },
  health_pee_logs: {
    load: (id) => sql`SELECT id, pet_id, owner_user_id FROM health_pee_logs WHERE id = ${id} LIMIT 1`,
    update: (id, owner, notes) => sql`
      UPDATE health_pee_logs SET notes = ${notes}, updated_at = now()
      WHERE id = ${id} AND owner_user_id = ${owner}
      RETURNING *
    `,
    remove: (id, owner) => sql`DELETE FROM health_pee_logs WHERE id = ${id} AND owner_user_id = ${owner} RETURNING id`,
  },
  health_vomit_logs: {
    load: (id) => sql`SELECT id, pet_id, owner_user_id FROM health_vomit_logs WHERE id = ${id} LIMIT 1`,
    update: (id, owner, notes) => sql`
      UPDATE health_vomit_logs SET notes = ${notes}, updated_at = now()
      WHERE id = ${id} AND owner_user_id = ${owner}
      RETURNING *
    `,
    remove: (id, owner) => sql`DELETE FROM health_vomit_logs WHERE id = ${id} AND owner_user_id = ${owner} RETURNING id`,
  },
  health_weight_logs: {
    load: (id) => sql`SELECT id, pet_id, owner_user_id FROM health_weight_logs WHERE id = ${id} LIMIT 1`,
    update: (id, owner, notes) => sql`
      UPDATE health_weight_logs SET notes = ${notes}, updated_at = now()
      WHERE id = ${id} AND owner_user_id = ${owner}
      RETURNING *
    `,
    remove: (id, owner) => sql`DELETE FROM health_weight_logs WHERE id = ${id} AND owner_user_id = ${owner} RETURNING id`,
  },
  health_mobility_logs: {
    load: (id) => sql`SELECT id, pet_id, owner_user_id FROM health_mobility_logs WHERE id = ${id} LIMIT 1`,
    update: (id, owner, notes) => sql`
      UPDATE health_mobility_logs SET notes = ${notes}, updated_at = now()
      WHERE id = ${id} AND owner_user_id = ${owner}
      RETURNING *
    `,
    remove: (id, owner) => sql`DELETE FROM health_mobility_logs WHERE id = ${id} AND owner_user_id = ${owner} RETURNING id`,
  },
  health_general_checks: {
    load: (id) => sql`SELECT id, pet_id, owner_user_id FROM health_general_checks WHERE id = ${id} LIMIT 1`,
    update: (id, owner, notes) => sql`
      UPDATE health_general_checks SET notes = ${notes}, updated_at = now()
      WHERE id = ${id} AND owner_user_id = ${owner}
      RETURNING *
    `,
    remove: (id, owner) => sql`DELETE FROM health_general_checks WHERE id = ${id} AND owner_user_id = ${owner} RETURNING id`,
  },
};
