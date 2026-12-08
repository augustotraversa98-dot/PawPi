// Editing an entry of the vet record (allergy, condition, surgery, lab result, the owner's own note).
//
// Who may edit: the people who may add (the pet's owner and its active family members, resolvePetLogOwner), so a typo is
// corrected in place instead of removed and added again. An entry a vet added (through their business or a record link)
// stays the vet's: nobody else rewrites it (409 `vet_entry`); the vet corrects their own note through their own route.
// Who edited it and when is written by the database (0176: updated_by_user_id, pet_record_changes), never by this code.

import { resolvePetLogOwner } from "./petLogAccess";

/** Reads the id from the body: a positive integer, or null. */
export function editId(body) {
  const n = Number(body?.id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * `row` is `{ pet_id, j }` (j = to_jsonb of the entry) as the caller's own SELECT returned it, or undefined.
 * Answers `{ gate }` when the caller may edit it, else `{ error, status, code? }` to return as is.
 */
export async function gateRecordEdit(callerId, row) {
  if (!row) return { error: "Record not found", status: 404 };
  const gate = await resolvePetLogOwner(callerId, row.pet_id);
  if (gate.error) return gate;
  const j = row.j || {};
  if (j.added_by_provider_id != null || j.via_record_link === true) {
    return {
      error: "This entry was added by a vet. Only they can correct it.",
      status: 409,
      code: "vet_entry",
    };
  }
  return { gate };
}

/** A trimmed text value, or null for empty. `undefined` (not sent) stays undefined. */
export function textOrNull(v) {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

/** A YYYY-MM-DD date, null, or undefined (not sent). Anything else is invalid (returns false). */
export function dateOrNull(v) {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const s = String(v).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : false;
}

export function errorResponse(r) {
  return Response.json({ error: r.error, ...(r.code ? { code: r.code } : {}) }, { status: r.status });
}
