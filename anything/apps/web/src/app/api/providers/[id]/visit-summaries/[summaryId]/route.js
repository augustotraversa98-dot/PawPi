import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { isRecordId } from "@/app/api/utils/sharedWrites";
import { summaryIdFrom, visitStaffGate } from "@/app/api/utils/visitAccess";
import {
  cleanEmail,
  cleanLine,
  isMissingVisitTable,
  loadBusinessSummary,
  normalizeSummary,
  presentForBusiness,
  visitsUnavailableResponse,
  VISIT_LIMITS,
} from "@/app/api/utils/visitSummaries";

// /api/providers/[id]/visit-summaries/[summaryId] — one visit summary of this vet business (migration 0202).
//   GET    → { summary }            (with the transcript, for the editor)
//   PATCH  { summary?, status?, client_name?, client_email?, pet_name?, pet_species?, appointment_id? } → { summary }
//          The vet corrects the text and fills in a walk-in's details. appointment_id links the visit to one of this
//          business's bookings after the fact (only before it is on a pet's record). Unknown keys are ignored.
//   DELETE → 204 (soft delete; a summary already on a pet's record disappears from it too)
// Any active staff of the vet business; RLS repeats it. Nothing of the content is logged.

const notFound = () => Response.json({ error: "Not found" }, { status: 404 });

async function withTable(fn) {
  try {
    return await withSavepoint(fn);
  } catch (e) {
    if (isMissingVisitTable(e)) return visitsUnavailableResponse();
    throw e;
  }
}

async function GET(request, ctx) {
  try {
    const gate = await visitStaffGate(ctx.params);
    if (gate instanceof Response) return gate;
    const id = summaryIdFrom(ctx.params);
    if (!id) return notFound();
    const row = await withTable(() => loadBusinessSummary(gate.providerId, id));
    if (row instanceof Response) return row;
    if (!row) return notFound();
    return Response.json({ summary: presentForBusiness(row) });
  } catch (error) {
    console.error(`[visit-summaries] read failed (${error?.name || "Error"})`);
    return Response.json({ error: "Failed to load the visit" }, { status: 500 });
  }
}

async function PATCH(request, ctx) {
  try {
    const gate = await visitStaffGate(ctx.params);
    if (gate instanceof Response) return gate;
    const id = summaryIdFrom(ctx.params);
    if (!id) return notFound();
    const body = (await request.json().catch(() => null)) ?? null;
    if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Bad request" }, { status: 400 });

    const current = await withTable(() => loadBusinessSummary(gate.providerId, id));
    if (current instanceof Response) return current;
    if (!current) return notFound();

    const next = {
      summary: current.summary,
      status: current.status,
      client_name: current.client_name,
      client_email: current.client_email,
      pet_name: current.pet_name,
      pet_species: current.pet_species,
      pet_id: current.pet_id,
      owner_user_id: current.owner_user_id,
      appointment_id: current.appointment_id,
    };

    if (body.summary !== undefined) {
      if (!body.summary || typeof body.summary !== "object" || Array.isArray(body.summary)) {
        return Response.json({ error: "summary must be an object" }, { status: 400 });
      }
      // Only the sections sent change; the rest stay as they are.
      next.summary = normalizeSummary({ ...normalizeSummary(current.summary), ...body.summary });
    }
    if (body.status !== undefined) {
      if (body.status !== "draft" && body.status !== "final") return Response.json({ error: "Bad status" }, { status: 400 });
      next.status = body.status;
    }

    if (body.appointment_id !== undefined && body.appointment_id !== null) {
      if (!isRecordId(body.appointment_id)) return Response.json({ error: "Pick one patient", code: "bad_patient" }, { status: 400 });
      if (current.shared_at) {
        return Response.json({ error: "This summary is already on the pet's record", code: "already_shared" }, { status: 409 });
      }
      const rows = await sql`
        SELECT id, pet_id, owner_user_id FROM vet_appointments
        WHERE id = ${Number(body.appointment_id)} AND provider_id = ${gate.providerId} AND deleted_at IS NULL
        LIMIT 1
      `;
      if (!rows[0]) return Response.json({ error: "That appointment isn't on your calendar", code: "bad_patient" }, { status: 404 });
      Object.assign(next, {
        pet_id: rows[0].pet_id,
        owner_user_id: rows[0].owner_user_id,
        appointment_id: rows[0].id,
        client_name: null,
        client_email: null,
        pet_name: null,
        pet_species: null,
      });
    }

    // A walk-in's details (a linked pet's names come from PawPi and are not editable here).
    if (next.pet_id == null) {
      for (const [key, max] of [
        ["client_name", VISIT_LIMITS.nameChars],
        ["pet_name", VISIT_LIMITS.nameChars],
        ["pet_species", VISIT_LIMITS.speciesChars],
      ]) {
        if (body[key] !== undefined) next[key] = cleanLine(body[key], max);
      }
      if (body.client_email !== undefined) {
        const raw = typeof body.client_email === "string" ? body.client_email.trim() : "";
        const email = cleanEmail(raw);
        if (raw && !email) return Response.json({ error: "That email doesn't look right", code: "bad_email" }, { status: 400 });
        next.client_email = email;
      }
    }

    const updated = await withTable(
      () => sql`
        UPDATE vet_visit_summaries SET
          summary = ${JSON.stringify(normalizeSummary(next.summary))}::jsonb,
          status = ${next.status},
          client_name = ${next.client_name},
          client_email = ${next.client_email},
          pet_name = ${next.pet_name},
          pet_species = ${next.pet_species},
          pet_id = ${next.pet_id},
          owner_user_id = ${next.owner_user_id},
          appointment_id = ${next.appointment_id},
          updated_at = now()
        WHERE id = ${id} AND provider_id = ${gate.providerId} AND deleted_at IS NULL
        RETURNING id
      `,
    );
    if (updated instanceof Response) return updated;
    if (!updated[0]) return notFound();
    return Response.json({ summary: presentForBusiness(await loadBusinessSummary(gate.providerId, id)) });
  } catch (error) {
    console.error(`[visit-summaries] update failed (${error?.name || "Error"})`);
    return Response.json({ error: "Failed to save the visit" }, { status: 500 });
  }
}

async function DELETE(request, ctx) {
  try {
    const gate = await visitStaffGate(ctx.params);
    if (gate instanceof Response) return gate;
    const id = summaryIdFrom(ctx.params);
    if (!id) return notFound();
    const rows = await withTable(
      () => sql`
        UPDATE vet_visit_summaries SET deleted_at = now(), updated_at = now()
        WHERE id = ${id} AND provider_id = ${gate.providerId} AND deleted_at IS NULL
        RETURNING id
      `,
    );
    if (rows instanceof Response) return rows;
    if (!rows[0]) return notFound();
    return new Response(null, { status: 204 });
  } catch (error) {
    console.error(`[visit-summaries] delete failed (${error?.name || "Error"})`);
    return Response.json({ error: "Failed to delete the visit" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedGET as GET, wrappedPATCH as PATCH, wrappedDELETE as DELETE };
