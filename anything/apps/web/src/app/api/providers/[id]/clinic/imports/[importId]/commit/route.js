import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { clinicUnavailableResponse, isMissingClinicTable } from "@/app/api/utils/clinicFile";
import { clientMatchKeys } from "@/app/api/utils/clinicImportMapping";

// POST /api/providers/[id]/clinic/imports/[importId]/commit — write a reviewed import into the clinic file.
//
// This is the only place the import touches the clinic file, and it only runs when a vet asks it to. Pressing commit
// IS the confirmation of the codes the preview proposed (species_key, visit_type, body_systems, vaccine_key): a vet
// who disagrees with one corrects the row first, or clears it.
//
// RULES, in order of importance:
//   • No duplicate people. A row finds a client already in THIS clinic by document, then email, then phone, then the
//     name as written — the same keys the dedupe indexes in 0210 exist for. Within one file, the first row that
//     mentions someone creates them and every later row attaches to that same person.
//   • Rows the vet skipped, and rows with nothing in them, are left alone.
//   • Every row written carries this import's id, so the whole run can be undone in one act.
//   • A row that fails is marked `failed` with its reason and the rest carry on: one bad line out of 4,000 must not
//     cost a vet the other 3,999.
//   • A row already imported is never written twice, so a commit can be run again after a failure.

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
  const importId = Number(params.importId);
  if (!Number.isInteger(importId) || importId <= 0) {
    return { response: Response.json({ error: "import_invalid", code: "import_invalid" }, { status: 400 }) };
  }
  return { userId, providerId: params.id, importId };
}

/** The clinic's existing client for these keys, tried in order. Only ever within this provider. */
async function findClient(providerId, client) {
  for (const key of clientMatchKeys(client)) {
    let rows = [];
    if (key.by === "doc_number") {
      rows = await sql`
        SELECT id FROM clinic_clients
        WHERE provider_id = ${providerId} AND deleted_at IS NULL
          AND regexp_replace(coalesce(doc_number, ''), '\\D', '', 'g') = ${key.value}
        LIMIT 1
      `;
    } else if (key.by === "email") {
      rows = await sql`
        SELECT id FROM clinic_clients
        WHERE provider_id = ${providerId} AND deleted_at IS NULL AND lower(email) = ${key.value}
        LIMIT 1
      `;
    } else if (key.by === "phone") {
      rows = await sql`
        SELECT id FROM clinic_clients
        WHERE provider_id = ${providerId} AND deleted_at IS NULL
          AND regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = ${key.value}
        LIMIT 1
      `;
    } else {
      rows = await sql`
        SELECT id FROM clinic_clients
        WHERE provider_id = ${providerId} AND deleted_at IS NULL AND lower(trim(name)) = ${key.value}
        LIMIT 1
      `;
    }
    if (rows.length > 0) return rows[0].id;
  }
  return null;
}

async function findPatient(providerId, clientId, patient) {
  if (patient.microchip_id) {
    const byChip = await sql`
      SELECT id FROM clinic_patients
      WHERE provider_id = ${providerId} AND deleted_at IS NULL AND microchip_id = ${patient.microchip_id}
      LIMIT 1
    `;
    if (byChip.length > 0) return byChip[0].id;
  }
  if (!clientId) return null;
  const byName = await sql`
    SELECT id FROM clinic_patients
    WHERE provider_id = ${providerId} AND deleted_at IS NULL AND client_id = ${clientId}
      AND lower(trim(name)) = ${String(patient.name ?? "").trim().toLowerCase()}
    LIMIT 1
  `;
  return byName.length > 0 ? byName[0].id : null;
}

async function POST(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, importId, userId } = a;

    try {
      const found = await sql`
        SELECT * FROM clinic_imports WHERE id = ${importId} AND provider_id = ${providerId} LIMIT 1
      `;
      if (found.length === 0) {
        return Response.json({ error: "import_not_found", code: "import_not_found" }, { status: 404 });
      }
      const record = found[0];
      if (record.status === "committed") {
        return Response.json(
          { error: "This import has already been applied.", code: "import_committed" },
          { status: 409 },
        );
      }
      if (record.status === "undone") {
        return Response.json(
          { error: "This import was undone. Upload the file again.", code: "import_undone" },
          { status: 409 },
        );
      }

      const rows = await sql`
        SELECT * FROM clinic_import_rows
        WHERE import_id = ${importId} AND provider_id = ${providerId}
          AND status NOT IN ('skipped', 'empty', 'imported')
        ORDER BY row_number ASC
      `;

      const written = { clients: 0, patients: 0, visits: 0, treatments: 0 };
      const failed = [];
      // Within one file, the first row that mentions someone creates them; the rest attach to that same person.
      const clientByKey = new Map();
      const patientByKey = new Map();

      for (const row of rows) {
        const parsed = row.parsed ?? {};
        const proposed = row.proposed ?? {};
        try {
          // ── the person ──
          let clientId = null;
          if (parsed.client?.name) {
            const keys = clientMatchKeys(parsed.client);
            const cacheKey = keys[0]?.value ?? null;
            clientId = cacheKey ? clientByKey.get(cacheKey) ?? null : null;
            if (!clientId) clientId = await findClient(providerId, parsed.client);
            if (!clientId) {
              const inserted = await sql`
                INSERT INTO clinic_clients (
                  provider_id, name, doc_type, doc_number, phone, email, address, notes, balance_note,
                  source, import_id, created_by_user_id
                ) VALUES (
                  ${providerId}, ${parsed.client.name}, ${parsed.client.doc_type ?? null},
                  ${parsed.client.doc_number ?? null}, ${parsed.client.phone ?? null}, ${parsed.client.email ?? null},
                  ${parsed.client.address ?? null}, ${parsed.client.notes ?? null},
                  ${parsed.client.balance_note ?? null}, 'import', ${importId}, ${userId}
                )
                RETURNING id
              `;
              clientId = inserted[0].id;
              written.clients += 1;
            }
            if (cacheKey) clientByKey.set(cacheKey, clientId);
          }

          // ── the animal ──
          let patientId = null;
          if (parsed.patient?.name) {
            const cacheKey = `${clientId ?? "none"}|${String(parsed.patient.name).trim().toLowerCase()}`;
            patientId = patientByKey.get(cacheKey) ?? null;
            if (!patientId) patientId = await findPatient(providerId, clientId, parsed.patient);
            if (!patientId) {
              const inserted = await sql`
                INSERT INTO clinic_patients (
                  provider_id, client_id, name, species, species_key, breed, sex, birth_date, weight_kg, colour,
                  microchip_id, neutered, notes, internal_notes, source, import_id, created_by_user_id
                ) VALUES (
                  ${providerId}, ${clientId}, ${parsed.patient.name}, ${parsed.patient.species ?? null},
                  ${proposed.species_key ?? null}, ${parsed.patient.breed ?? null}, ${parsed.patient.sex ?? null},
                  ${parsed.patient.birth_date ?? null}, ${parsed.patient.weight_kg ?? null},
                  ${parsed.patient.colour ?? null}, ${parsed.patient.microchip_id ?? null},
                  ${parsed.patient.neutered ?? null}, ${parsed.patient.notes ?? null},
                  ${parsed.patient.internal_notes ?? null}, 'import', ${importId}, ${userId}
                )
                RETURNING id
              `;
              patientId = inserted[0].id;
              written.patients += 1;
            }
            patientByKey.set(cacheKey, patientId);
          }

          // Without an animal there is nowhere to hang a history, so the row stops here with its person saved.
          let visitId = null;
          let treatmentId = null;
          if (patientId) {
            if (parsed.visit?.visit_date) {
              const inserted = await sql`
                INSERT INTO clinic_visits (
                  provider_id, patient_id, visit_date, visit_type, body_systems, reason, exam, diagnosis, plan,
                  notes, vet_name, source, import_id, created_by_user_id
                ) VALUES (
                  ${providerId}, ${patientId}, ${parsed.visit.visit_date}, ${proposed.visit_type ?? null},
                  ${proposed.body_systems ?? []}, ${parsed.visit.reason ?? null}, ${parsed.visit.exam ?? null},
                  ${parsed.visit.diagnosis ?? null}, ${parsed.visit.plan ?? null}, ${parsed.visit.notes ?? null},
                  ${parsed.visit.vet_name ?? null}, 'import', ${importId}, ${userId}
                )
                RETURNING id
              `;
              visitId = inserted[0].id;
              written.visits += 1;
            }
            if (parsed.treatment?.name) {
              const kind = parsed.treatment.kind ?? "other";
              const inserted = await sql`
                INSERT INTO clinic_treatments (
                  provider_id, patient_id, visit_id, kind, vaccine_key, name, given_on, next_due_on, lot, notes,
                  source, import_id, created_by_user_id
                ) VALUES (
                  ${providerId}, ${patientId}, ${visitId}, ${kind},
                  ${kind === "vaccine" ? proposed.vaccine_key ?? null : null}, ${parsed.treatment.name},
                  ${parsed.treatment.given_on ?? null}, ${parsed.treatment.next_due_on ?? null},
                  ${parsed.treatment.lot ?? null}, ${parsed.treatment.notes ?? null}, 'import', ${importId}, ${userId}
                )
                RETURNING id
              `;
              treatmentId = inserted[0].id;
              written.treatments += 1;
            }
          }

          await sql`
            UPDATE clinic_import_rows SET
              status = 'imported',
              clinic_client_id = ${clientId},
              clinic_patient_id = ${patientId},
              clinic_visit_id = ${visitId},
              clinic_treatment_id = ${treatmentId},
              updated_at = now()
            WHERE id = ${row.id} AND provider_id = ${providerId}
          `;
        } catch (rowError) {
          // One bad line must not cost the vet the rest of the file.
          failed.push({ row: row.row_number, reason: rowError?.message?.slice(0, 200) ?? "unknown" });
          await sql`
            UPDATE clinic_import_rows SET status = 'failed', updated_at = now()
            WHERE id = ${row.id} AND provider_id = ${providerId}
          `;
        }
      }

      const updated = await sql`
        UPDATE clinic_imports SET
          status = ${failed.length > 0 && written.patients === 0 && written.clients === 0 ? "failed" : "committed"},
          counts = counts || ${JSON.stringify({ written, failed: failed.length })}::jsonb,
          committed_at = now(),
          committed_by_user_id = ${userId},
          error = ${failed.length > 0 ? `${failed.length} row(s) could not be imported` : null},
          updated_at = now()
        WHERE id = ${importId} AND provider_id = ${providerId}
        RETURNING *
      `;

      return Response.json({ import: updated[0], written, failed });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[POST /api/providers/[id]/clinic/imports/[importId]/commit] Error:", error.message);
    return Response.json({ error: "Failed to apply the import" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
