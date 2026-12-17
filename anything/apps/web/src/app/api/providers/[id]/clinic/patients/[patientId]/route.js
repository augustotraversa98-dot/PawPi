import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import {
  clinicUnavailableResponse,
  isMissingClinicTable,
  normalizePatient,
  patchFields,
  PATIENT_PATCH_FIELDS,
} from "@/app/api/utils/clinicFile";

// One patient of the clinic file, with its whole history (migration 0210):
//   GET     patient + client + visits (newest first) + treatments + conditions and allergies + appointments
//   PATCH   edit the patient, or say whose it is (client_id)
//   DELETE  soft-delete. Visits and treatments stay attached, so the history survives a mis-tap.
//
// `internal_notes` is returned here because the reader is the clinic's own staff. The claim flow (later) is what
// decides whether it travels to the owner, and by default it does not.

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
  const patientId = Number(params.patientId);
  if (!Number.isInteger(patientId) || patientId <= 0) {
    return { response: Response.json({ error: "patient_invalid", code: "patient_invalid" }, { status: 400 }) };
  }
  return { userId, providerId: params.id, patientId };
}

/**
 * The PawPi side of one patient: the account it is linked to (0215/0222), and the open or refused request if the clinic
 * has already asked. `asked` is what the panel's button goes by, so it never asks twice.
 */
async function linkState(providerId, patientId, petId) {
  const pet = petId
    ? ((
        await sql`
          SELECT p.id AS pet_id, p.name, p.handle, u.full_name AS owner_name, u.username AS owner_username
          FROM pets p LEFT JOIN user_profiles u ON u.id = p.owner_user_id
          WHERE p.id = ${petId} LIMIT 1`
      ) ?? [])[0] ?? null
    : null;
  let request = null;
  try {
    [request] = (await withSavepoint(
      () => sql`
        SELECT id, status, created_at, decided_at FROM clinic_link_requests
        WHERE patient_id = ${patientId} AND provider_id = ${providerId}
        ORDER BY id DESC LIMIT 1`,
    )) ?? [];
  } catch (e) {
    if (!/clinic_link_requests/.test(e?.message ?? "")) throw e;
  }
  return { pet: pet ?? null, request: request ?? null };
}

const notFound = () =>
  Response.json({ error: "patient_not_found", code: "patient_not_found" }, { status: 404 });

async function GET(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, patientId } = a;

    try {
      const rows = await sql`
        SELECT p.*, p.birth_date::text AS birth_date, p.deceased_on::text AS deceased_on, c.name AS client_name, c.phone AS client_phone, c.email AS client_email
        FROM clinic_patients p
        LEFT JOIN clinic_clients c ON c.id = p.client_id AND c.deleted_at IS NULL
        WHERE p.id = ${patientId} AND p.provider_id = ${providerId} AND p.deleted_at IS NULL
        LIMIT 1
      `;
      if (rows.length === 0) return notFound();

      const visits = await sql`
        SELECT *, visit_date::text AS visit_date FROM clinic_visits
        WHERE patient_id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        ORDER BY clinic_visits.visit_date DESC, id DESC
      `;
      const treatments = await sql`
        SELECT *, given_on::text AS given_on, next_due_on::text AS next_due_on FROM clinic_treatments
        WHERE patient_id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        ORDER BY coalesce(clinic_treatments.given_on, clinic_treatments.next_due_on) DESC NULLS LAST, id DESC
      `;
      const alerts = await sql`
        SELECT id, kind, name FROM clinic_patient_alerts
        WHERE patient_id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        ORDER BY kind, name
      `;
      // The ones still to come. The past ones are in Reservas, and what was done in them is a visit.
      const appointments = await sql`
        SELECT a.id, a.appointment_date::text AS appointment_date, coalesce(e.starts_at, a.starts_at) AS starts_at,
          a.service, a.vet_name, e.id IS NOT NULL AS in_calendar
        FROM clinic_appointments a
        LEFT JOIN provider_calendar_entries e ON e.id = a.calendar_entry_id
        WHERE a.patient_id = ${patientId} AND a.provider_id = ${providerId} AND a.deleted_at IS NULL
          AND coalesce(a.status, 'scheduled') = 'scheduled' AND e.deleted_at IS NULL
          AND coalesce(e.starts_at, a.starts_at, a.appointment_date + time '23:59') > now()
        ORDER BY a.appointment_date, 3
      `;
      // Who it belongs to in PawPi, and whether we have asked (0222). Before that migration is applied the table is
      // not there yet, which only means nothing has been asked.
      const link = await linkState(providerId, patientId, rows[0].pet_id);
      return Response.json({ patient: rows[0], visits, treatments, alerts, appointments, link });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[GET /api/providers/[id]/clinic/patients/[patientId]] Error:", error.message);
    return Response.json({ error: "Failed to load the patient" }, { status: 500 });
  }
}

async function PATCH(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, patientId } = a;
    const body = await request.json().catch(() => ({}));

    try {
      // An edit changes the fields it names and NOTHING else (see the client route): the stored row is read first and
      // every field the body left out is written back as it stands. Sending a field as null still clears it.
      const current = await sql`
        SELECT * FROM clinic_patients
        WHERE id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        LIMIT 1
      `;
      if (current.length === 0) return notFound();

      const { given, merged } = patchFields(current[0], body, PATIENT_PATCH_FIELDS);
      const { patient, error, issues } = normalizePatient(merged);
      if (error) return Response.json({ error, code: error }, { status: 400 });
      const value = (field) => (given.includes(field) ? patient[field] : current[0][field] ?? null);

      // Whose it is: one of this clinic's clients, and no longer a question once the owner has it in PawPi.
      let clientId = current[0].client_id;
      if (Object.hasOwn(body, "client_id") && body.client_id !== clientId) {
        const [owner] = current[0].pet_id ? [] : await sql`
          SELECT id FROM clinic_clients
          WHERE id = ${Number(body.client_id) || 0} AND provider_id = ${providerId} AND deleted_at IS NULL`;
        if (!owner) return Response.json({ error: "client_invalid", code: "client_invalid" }, { status: 400 });
        clientId = owner.id;
      }

      const rows = await sql`
        UPDATE clinic_patients SET
          client_id = ${clientId},
          name = ${value("name")},
          species = ${value("species")},
          species_key = ${value("species_key")},
          breed = ${value("breed")},
          sex = ${value("sex")},
          birth_date = ${value("birth_date")},
          weight_kg = ${value("weight_kg")},
          colour = ${value("colour")},
          microchip_id = ${value("microchip_id")},
          neutered = ${value("neutered")},
          deceased_on = ${value("deceased_on")},
          notes = ${value("notes")},
          internal_notes = ${value("internal_notes")},
          updated_at = now()
        WHERE id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        RETURNING *
      `;
      if (rows.length === 0) return notFound();
      return Response.json({ patient: rows[0], issues: issues.filter((i) => given.includes(i.field)) });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[PATCH /api/providers/[id]/clinic/patients/[patientId]] Error:", error.message);
    return Response.json({ error: "Failed to save the patient" }, { status: 500 });
  }
}

async function DELETE(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, patientId } = a;

    try {
      const rows = await sql`
        UPDATE clinic_patients SET deleted_at = now(), updated_at = now()
        WHERE id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        RETURNING id
      `;
      if (rows.length === 0) return notFound();
      return Response.json({ deleted: true });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[DELETE /api/providers/[id]/clinic/patients/[patientId]] Error:", error.message);
    return Response.json({ error: "Failed to remove the patient" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedGET as GET, wrappedPATCH as PATCH, wrappedDELETE as DELETE };
