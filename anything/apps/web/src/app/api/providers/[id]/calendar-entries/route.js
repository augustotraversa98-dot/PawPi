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

// Business calendar — what the business adds BY HAND (migration 0174, provider_calendar_entries):
//   GET  ?from=&to=           any active staff: the provider's live entries overlapping [from, to)
//   GET  ?view=clients&q=     any active staff: past clients/pets to pre-fill a new appointment
//                             (from this provider's own entries + its PawPi bookings; names only)
//   POST                      any active staff: add an appointment or a block. An appointment whose
//                             client email + pet name match ONE pet of a PawPi account (0175) is
//                             booked onto that pet as a confirmed PawPi booking instead ({ booking,
//                             linked: true }), so it shows in the owner's app and they are notified.
//
// OPERATIONAL like booking management: front desk adds and moves things, so ALL_PROVIDER_ROLES.
// RLS (0174) scopes every row to active staff of its provider; every query here ALSO filters by
// provider_id. No pet medical data is read or written.
//
// Before 0174 is applied the table is missing (42P01): GET answers an empty list with available:false
// (the grid keeps working, quick-add is hidden) and POST answers 503 calendar_entries_unavailable.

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
  return { userId, providerId: params.id };
}

async function GET(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId } = a;
    const { searchParams } = new URL(request.url);

    if (searchParams.get("view") === "clients") {
      const q = String(searchParams.get("q") ?? "").trim().slice(0, 60);
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      let manual = [];
      try {
        manual = await withSavepoint(
          () => sql`
            SELECT DISTINCT ON (lower(coalesce(client_name, '')), lower(coalesce(pet_name, '')))
              client_name, client_email, client_phone, pet_name, pet_species, updated_at
            FROM provider_calendar_entries
            WHERE provider_id = ${providerId}
              AND kind = 'appointment'
              AND deleted_at IS NULL
              AND (client_name ILIKE ${like} OR pet_name ILIKE ${like} OR client_email ILIKE ${like})
            ORDER BY lower(coalesce(client_name, '')), lower(coalesce(pet_name, '')), updated_at DESC
            LIMIT 20
          `,
        );
      } catch (e) {
        if (!isMissingEntriesTable(e)) throw e;
      }
      // PawPi clients who booked here: display name + pet only (no email — it is the owner's account
      // address, not something this business was given).
      const booked = await sql`
        SELECT DISTINCT ON (va.owner_user_id, va.pet_id)
          NULLIF(BTRIM(up.full_name), '') AS client_name,
          p.name AS pet_name,
          p.species AS pet_species
        FROM vet_appointments va
        LEFT JOIN pets p ON p.id = va.pet_id
        LEFT JOIN user_profiles up ON up.id = va.owner_user_id
        WHERE va.provider_id = ${providerId}
          AND va.deleted_at IS NULL
          AND (up.full_name ILIKE ${like} OR p.name ILIKE ${like})
        ORDER BY va.owner_user_id, va.pet_id, va.start_at DESC NULLS LAST
        LIMIT 20
      `;
      const seen = new Set();
      const clients = [];
      for (const r of [...manual, ...booked]) {
        const key = `${(r.client_name ?? "").toLowerCase()}|${(r.pet_name ?? "").toLowerCase()}`;
        if (seen.has(key) || (!r.client_name && !r.pet_name)) continue;
        seen.add(key);
        clients.push({
          client_name: r.client_name ?? null,
          client_email: r.client_email ?? null,
          client_phone: r.client_phone ?? null,
          pet_name: r.pet_name ?? null,
          pet_species: r.pet_species ?? null,
          source: r.client_email !== undefined ? "manual" : "pawpi",
        });
        if (clients.length >= 20) break;
      }
      return Response.json({ clients });
    }

    const from = searchParams.get("from");
    const to = searchParams.get("to");
    if (!from || !to || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
      return Response.json(
        { error: "from and to are required", code: "range_required" },
        { status: 400 },
      );
    }
    try {
      const entries = await withSavepoint(
        () => sql`
          SELECT
            e.id, e.provider_id, e.kind, e.starts_at, e.ends_at, e.title,
            e.client_name, e.client_email, e.client_phone, e.pet_name, e.pet_species,
            e.service_id, s.name AS service_name, e.notes, e.created_at, e.updated_at
          FROM provider_calendar_entries e
          LEFT JOIN provider_services s ON s.id = e.service_id
          WHERE e.provider_id = ${providerId}
            AND e.deleted_at IS NULL
            AND e.ends_at > ${from}
            AND e.starts_at < ${to}
          ORDER BY e.starts_at ASC, e.id ASC
        `,
      );
      return Response.json({ entries, available: true });
    } catch (e) {
      if (isMissingEntriesTable(e)) return Response.json({ entries: [], available: false });
      throw e;
    }
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[GET /api/providers/[id]/calendar-entries] Error:", error.message);
    return Response.json({ error: "Failed to load calendar entries" }, { status: 500 });
  }
}

async function POST(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, userId } = a;

    const body = (await request.json().catch(() => ({}))) ?? {};
    const { entry, error } = normalizeEntryInput(body);
    if (error) return Response.json({ error, code: error }, { status: 400 });

    // A service must be one of THIS provider's (never another business's id).
    let serviceName = null;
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

    // The client is on PawPi (their email + this pet): book it straight into their app.
    const booking = await bookForPawpiClient({ providerId, userId, entry, serviceName });
    if (booking) {
      let emailed = null;
      if (body.notify_client === true) {
        emailed = await emailClientAboutEntry({
          providerId,
          entry: { ...entry, starts_at: booking.start_at ?? entry.starts_at, ends_at: booking.end_at ?? entry.ends_at },
          serviceName,
          event: "created",
          lang: body.lang,
        });
      }
      return Response.json({ booking, linked: true, emailed }, { status: 201 });
    }

    let created;
    try {
      const rows = await withSavepoint(
        () => sql`
          INSERT INTO provider_calendar_entries (
            provider_id, kind, starts_at, ends_at, title,
            client_name, client_email, client_phone, pet_name, pet_species,
            service_id, notes, created_by_user_id
          ) VALUES (
            ${providerId}, ${entry.kind}, ${entry.starts_at}, ${entry.ends_at}, ${entry.title ?? null},
            ${entry.client_name ?? null}, ${entry.client_email ?? null}, ${entry.client_phone ?? null},
            ${entry.pet_name ?? null}, ${entry.pet_species ?? null},
            ${entry.service_id ?? null}, ${entry.notes ?? null}, ${userId}
          )
          RETURNING *
        `,
      );
      created = rows[0];
    } catch (e) {
      if (isMissingEntriesTable(e)) return unavailableResponse();
      throw e;
    }

    let emailed = null;
    if (body.notify_client === true && created.kind === "appointment" && created.client_email) {
      emailed = await emailClientAboutEntry({
        providerId,
        entry: created,
        serviceName,
        event: "created",
        lang: body.lang,
      });
    }
    return Response.json(
      { entry: { ...created, service_name: serviceName }, emailed },
      { status: 201 },
    );
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[POST /api/providers/[id]/calendar-entries] Error:", error.message);
    return Response.json({ error: "Failed to add to the calendar" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
