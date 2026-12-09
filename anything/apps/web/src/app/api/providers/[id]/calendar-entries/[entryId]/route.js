import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import {
  requireProviderRole,
  ALL_PROVIDER_ROLES,
} from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { normalizeEntryInput } from "@/app/api/utils/calendarEntries";
import {
  bookForPawpiClient,
  emailClientAboutEntry,
  isMissingEntriesTable,
  unavailableResponse,
} from "@/app/api/utils/calendarEntriesServer";

// One hand-added calendar entry (migration 0174):
//   PATCH  — edit fields and/or move it (starts_at + ends_at together: drag / resize on the grid).
//            notify_client:true + a client email → the client gets a "moved" email when the time changed,
//            or the full appointment details when the email was just added or changed.
//            When the new email / pet name matches ONE pet of a PawPi account (0175), the
//            appointment becomes a confirmed PawPi booking on that pet and this entry is retired.
//   DELETE — soft-delete (deleted_at), so it frees the slot for PawPi booking again.
// Any active staff. Every read/write is scoped to BOTH ids: another provider's entry id → 404.

async function authorize(params) {
  const session = await auth();
  if (!session?.user?.id) {
    return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const userId = await resolveUserId(session.user.id);
  if (userId === null) {
    return { response: Response.json({ error: "User profile not found" }, { status: 404 }) };
  }
  await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);
  return { userId, providerId: params.id, entryId: params.entryId };
}

async function loadEntry(providerId, entryId) {
  const rows = await withSavepoint(
    () => sql`
      SELECT * FROM provider_calendar_entries
      WHERE id = ${entryId} AND provider_id = ${providerId} AND deleted_at IS NULL
      LIMIT 1
    `,
  );
  return rows[0] ?? null;
}

async function PATCH(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, entryId, userId } = a;

    let current;
    try {
      current = await loadEntry(providerId, entryId);
    } catch (e) {
      if (isMissingEntriesTable(e)) return unavailableResponse();
      throw e;
    }
    if (!current) return Response.json({ error: "Not found" }, { status: 404 });

    const body = (await request.json().catch(() => ({}))) ?? {};
    const { entry, error } = normalizeEntryInput(body, { partial: true, kind: current.kind });
    if (error) return Response.json({ error, code: error }, { status: 400 });

    let serviceName;
    if (entry.service_id != null) {
      const s = await sql`
        SELECT id, name FROM provider_services
        WHERE id = ${entry.service_id} AND provider_id = ${providerId}
        LIMIT 1
      `;
      if (s.length === 0) {
        return Response.json({ error: "service_invalid", code: "service_invalid" }, { status: 400 });
      }
      serviceName = s[0].name ?? null;
    }

    const next = { ...current, ...entry };
    const rows = await sql`
      UPDATE provider_calendar_entries
      SET starts_at = ${next.starts_at},
          ends_at = ${next.ends_at},
          title = ${next.title ?? null},
          client_name = ${next.client_name ?? null},
          client_email = ${next.client_email ?? null},
          client_phone = ${next.client_phone ?? null},
          pet_name = ${next.pet_name ?? null},
          pet_species = ${next.pet_species ?? null},
          service_id = ${next.service_id ?? null},
          notes = ${next.notes ?? null},
          updated_at = NOW()
      WHERE id = ${entryId} AND provider_id = ${providerId} AND deleted_at IS NULL
      RETURNING *
    `;
    if (rows.length === 0) return Response.json({ error: "Not found" }, { status: 404 });
    const updated = rows[0];

    if (serviceName === undefined && updated.service_id != null) {
      const s = await sql`SELECT name FROM provider_services WHERE id = ${updated.service_id} LIMIT 1`;
      serviceName = s[0]?.name ?? null;
    }

    const moved =
      new Date(updated.starts_at).getTime() !== new Date(current.starts_at).getTime() ||
      new Date(updated.ends_at).getTime() !== new Date(current.ends_at).getTime();
    // An email added (or changed) on an edit has never had the details: send them in full.
    const emailIsNew =
      !!updated.client_email &&
      (updated.client_email ?? "").toLowerCase() !== (current.client_email ?? "").toLowerCase();
    // A client email (or pet name) added on an edit may now match a PawPi account: move the
    // appointment into the owner's app as a booking and retire this entry (0175).
    const petIsNew = (updated.pet_name ?? "") !== (current.pet_name ?? "");
    if (updated.kind === "appointment" && updated.client_email && (emailIsNew || petIsNew)) {
      const booking = await bookForPawpiClient({ providerId, userId, entry: updated, serviceName });
      if (booking) {
        await sql`
          UPDATE provider_calendar_entries SET deleted_at = NOW(), updated_at = NOW()
          WHERE id = ${entryId} AND provider_id = ${providerId}
        `;
        let emailed = null;
        if (body.notify_client === true && (emailIsNew || moved)) {
          emailed = await emailClientAboutEntry({
            providerId,
            entry: updated,
            serviceName,
            event: emailIsNew ? "created" : "moved",
            lang: body.lang,
          });
        }
        return Response.json({ booking, linked: true, emailed });
      }
    }

    let emailed = null;
    if (
      body.notify_client === true &&
      (moved || emailIsNew) &&
      updated.kind === "appointment" &&
      updated.client_email
    ) {
      emailed = await emailClientAboutEntry({
        providerId,
        entry: updated,
        serviceName,
        event: emailIsNew ? "created" : "moved",
        lang: body.lang,
      });
    }
    return Response.json({ entry: { ...updated, service_name: serviceName ?? null }, emailed });
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[PATCH /api/providers/[id]/calendar-entries/[entryId]] Error:", error.message);
    return Response.json({ error: "Failed to update the calendar" }, { status: 500 });
  }
}

async function DELETE(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, entryId } = a;
    let rows;
    try {
      rows = await withSavepoint(
        () => sql`
          UPDATE provider_calendar_entries
          SET deleted_at = NOW(), updated_at = NOW()
          WHERE id = ${entryId} AND provider_id = ${providerId} AND deleted_at IS NULL
          RETURNING id
        `,
      );
    } catch (e) {
      if (isMissingEntriesTable(e)) return unavailableResponse();
      throw e;
    }
    if (rows.length === 0) return Response.json({ error: "Not found" }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[DELETE /api/providers/[id]/calendar-entries/[entryId]] Error:", error.message);
    return Response.json({ error: "Failed to remove from the calendar" }, { status: 500 });
  }
}

const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedPATCH as PATCH, wrappedDELETE as DELETE };
