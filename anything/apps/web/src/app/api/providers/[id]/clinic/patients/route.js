import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import {
  clinicUnavailableResponse,
  isMissingClinicTable,
  normalizePatient,
  searchPattern,
} from "@/app/api/utils/clinicFile";

// The clinic's patients (migration 0210, clinic_patients): the animals a vet brings from their previous system.
//   GET  ?q=&client_id=&due_before=&limit=
//        any active staff. `due_before` lists the patients with a treatment due by that date — the "who is due this
//        week" question a clinic lives on.
//   POST any active staff: add a patient, optionally under one of this clinic's clients.
//
// A patient's pet_id stays empty until the owner joins PawPi and claims it; nothing here sets it.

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

function limitOf(searchParams) {
  const n = Number(searchParams.get("limit"));
  return Number.isInteger(n) && n > 0 && n <= 200 ? n : 50;
}

function idOf(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function GET(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId } = a;
    const { searchParams } = new URL(request.url);
    const q = String(searchParams.get("q") ?? "").trim();
    const clientId = idOf(searchParams.get("client_id"));
    const dueBefore = searchParams.get("due_before");
    const limit = limitOf(searchParams);

    // Written out per filter rather than composed: every query in this codebase is a whole statement, and each one
    // here filters by provider_id of its own accord.
    let patients;
    try {
      if (clientId) {
        patients = await sql`
          SELECT p.*, c.name AS client_name, c.phone AS client_phone, c.email AS client_email
          FROM clinic_patients p
          LEFT JOIN clinic_clients c ON c.id = p.client_id AND c.deleted_at IS NULL
          WHERE p.provider_id = ${providerId} AND p.deleted_at IS NULL AND p.client_id = ${clientId}
          ORDER BY p.name ASC
          LIMIT ${limit}
        `;
      } else if (dueBefore && /^\d{4}-\d{2}-\d{2}$/.test(dueBefore)) {
        patients = await sql`
          SELECT p.*, c.name AS client_name, c.phone AS client_phone, c.email AS client_email
          FROM clinic_patients p
          LEFT JOIN clinic_clients c ON c.id = p.client_id AND c.deleted_at IS NULL
          WHERE p.provider_id = ${providerId} AND p.deleted_at IS NULL
            AND EXISTS (
              SELECT 1 FROM clinic_treatments t
              WHERE t.patient_id = p.id AND t.deleted_at IS NULL
                AND t.next_due_on IS NOT NULL AND t.next_due_on <= ${dueBefore}
            )
          ORDER BY p.name ASC
          LIMIT ${limit}
        `;
      } else if (q) {
        patients = await sql`
          SELECT p.*, c.name AS client_name, c.phone AS client_phone, c.email AS client_email
          FROM clinic_patients p
          LEFT JOIN clinic_clients c ON c.id = p.client_id AND c.deleted_at IS NULL
          WHERE p.provider_id = ${providerId} AND p.deleted_at IS NULL
            AND (p.name ILIKE ${searchPattern(q)}
                 OR p.microchip_id ILIKE ${searchPattern(q)}
                 OR c.name ILIKE ${searchPattern(q)})
          ORDER BY p.name ASC
          LIMIT ${limit}
        `;
      } else {
        patients = await sql`
          SELECT p.*, c.name AS client_name, c.phone AS client_phone, c.email AS client_email
          FROM clinic_patients p
          LEFT JOIN clinic_clients c ON c.id = p.client_id AND c.deleted_at IS NULL
          WHERE p.provider_id = ${providerId} AND p.deleted_at IS NULL
          ORDER BY p.updated_at DESC
          LIMIT ${limit}
        `;
      }
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }

    return Response.json({ patients, available: true });
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[GET /api/providers/[id]/clinic/patients] Error:", error.message);
    return Response.json({ error: "Failed to load the patients" }, { status: 500 });
  }
}

async function POST(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, userId } = a;
    const body = await request.json().catch(() => ({}));

    const { patient, error, issues } = normalizePatient(body);
    if (error) return Response.json({ error, code: error }, { status: 400 });

    const clientId = idOf(body.client_id);
    let created;
    try {
      // A patient may only hang off a client of THIS clinic.
      if (clientId) {
        const owner = await sql`
          SELECT id FROM clinic_clients
          WHERE id = ${clientId} AND provider_id = ${providerId} AND deleted_at IS NULL
          LIMIT 1
        `;
        if (owner.length === 0) {
          return Response.json({ error: "client_invalid", code: "client_invalid" }, { status: 400 });
        }
      }

      const rows = await sql`
        INSERT INTO clinic_patients (
          provider_id, client_id, name, species, species_key, breed, sex, birth_date, weight_kg, colour,
          microchip_id, neutered, deceased_on, notes, internal_notes, source, created_by_user_id
        ) VALUES (
          ${providerId}, ${clientId}, ${patient.name}, ${patient.species}, ${patient.species_key},
          ${patient.breed}, ${patient.sex},
          ${patient.birth_date}, ${patient.weight_kg}, ${patient.colour}, ${patient.microchip_id},
          ${patient.neutered}, ${patient.deceased_on}, ${patient.notes}, ${patient.internal_notes},
          'manual', ${userId}
        )
        RETURNING *
      `;
      created = rows[0];
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }

    // `issues` is what could not be stored as given (an unreadable weight, a species key we do not know). Nothing is
    // dropped in silence: the caller is told, and the importer shows the row for the vet to fix.
    return Response.json({ patient: created, issues }, { status: 201 });
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[POST /api/providers/[id]/clinic/patients] Error:", error.message);
    return Response.json({ error: "Failed to add the patient" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
