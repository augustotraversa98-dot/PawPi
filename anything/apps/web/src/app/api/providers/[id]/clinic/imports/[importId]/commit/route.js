import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { clinicUnavailableResponse, isMissingClinicTable } from "@/app/api/utils/clinicFile";
import { clientMatchKeys, fileGroupKey } from "@/app/api/utils/clinicImportMapping";

// POST /api/providers/[id]/clinic/imports/[importId]/commit — write a reviewed import into the clinic file.
//
// This is the only place the import touches the clinic file, and it only runs when a vet asks it to. Pressing commit
// IS the confirmation of the codes the preview proposed (species_key, visit_type, body_systems, vaccine_key): a vet
// who disagrees with one corrects the row first, or clears it.
//
// RULES, in order of importance:
//   • No duplicate people, and no MERGED people. A row finds a client already in this clinic by document, then
//     email, then a phone that agrees with the name. Never by a name alone: two different María Gonzálezes are two
//     people. Within one file, rows are grouped by fileGroupKey, where a shared name IS evidence (the clinic
//     exported them together).
//   • No duplicate history. A visit on the same date for the same patient, or the same treatment on the same day, is
//     taken to be the row the clinic already has — so re-importing a file, or committing twice, adds nothing.
//   • Rows the vet skipped, and rows with nothing in them, are left alone.
//   • Every row written carries this import's id, so the whole run can be undone in one act.
//   • A row that fails is marked `failed` and the rest carry on, each row inside its own SAVEPOINT: without one, a
//     single database error poisons the request transaction and the whole import is lost with a 500.
//   • A row already imported is never written twice, so a commit can be run again after a failure.
//   • ONE commit at a time, and at most ROW_BUDGET rows per call. Two parallel commits used to both answer 200 and
//     write every record twice. The import is locked FOR UPDATE and parked in 'committing' while a batch runs; the
//     answer says how many rows remain, and the panel calls again until none do.

/**
 * What a failed row is allowed to say back. NEVER the driver's own message: it quotes the row's own values, column
 * lists and constraint names, and this answer is read by every staff member of the clinic. The full error, with its
 * SQLSTATE, goes to our logs instead.
 */
function rowFailureReason(error) {
  // A date the driver itself refuses never reaches Postgres: porsager turns a bound date into a JS Date first and
  // throws a plain RangeError ("Invalid time value"), with no SQLSTATE to read.
  if (error instanceof RangeError) return "date_invalid";
  switch (typeof error?.code === "string" ? error.code : null) {
    case "22007":
    case "22008":
      return "date_invalid";
    case "22001":
      return "value_too_long";
    case "22P02":
      return "value_unreadable";
    case "23502":
      return "value_required";
    case "23503":
      return "missing_reference";
    case "23505":
      return "duplicate";
    case "23514":
      return "value_refused";
    default:
      return "row_failed";
  }
}

/** Rows written per call. A row costs several round trips, so this bounds one request's time, not the import's size. */
const ROW_BUDGET = 250;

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
    } else if (key.by === "email_name") {
      // A couple share one mailbox, so the name has to agree as well.
      rows = await sql`
        SELECT id FROM clinic_clients
        WHERE provider_id = ${providerId} AND deleted_at IS NULL AND lower(email) = ${key.value}
          AND lower(trim(name)) = ${key.name}
        LIMIT 1
      `;
    } else if (key.by === "phone_name") {
      // A household shares a phone, so the name has to agree as well.
      rows = await sql`
        SELECT id FROM clinic_clients
        WHERE provider_id = ${providerId} AND deleted_at IS NULL
          AND regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = ${key.value}
          AND lower(trim(name)) = ${key.name}
        LIMIT 1
      `;
    }
    if (rows.length > 0) return rows[0].id;
  }
  return null;
}

/**
 * The clinic's existing animal, by chip or by (this client + this name).
 * Without a client there is no safe match by name: "Luna" belongs to dozens of people.
 */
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
      // Lock the import row, so two commits of the same file cannot both run. The second waits here and then sees
      // 'committing' or 'committed'.
      const found = await sql`
        SELECT * FROM clinic_imports
        WHERE id = ${importId} AND provider_id = ${providerId}
        FOR UPDATE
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
      // 'committing' is NOT refused here: it is how a long import continues. Two commits cannot interleave because
      // the SELECT above holds this row's lock for the whole transaction, so a second request waits and then writes
      // the NEXT batch — which is what it should do. Writing the same row twice is prevented three ways over: the
      // lock, the row's own 'imported' status, and the visit/treatment match below.
      await sql`
        UPDATE clinic_imports SET status = 'committing', committing_at = now(), updated_at = now()
        WHERE id = ${importId} AND provider_id = ${providerId}
      `;

      const pending = await sql`
        SELECT count(*)::int AS n FROM clinic_import_rows
        WHERE import_id = ${importId} AND provider_id = ${providerId}
          AND status NOT IN ('skipped', 'empty', 'imported')
      `;
      const rows = await sql`
        SELECT * FROM clinic_import_rows
        WHERE import_id = ${importId} AND provider_id = ${providerId}
          AND status NOT IN ('skipped', 'empty', 'imported')
        ORDER BY row_number ASC
        LIMIT ${ROW_BUDGET}
      `;

      const written = { clients: 0, patients: 0, visits: 0, treatments: 0 };
      const reused = { clients: 0, patients: 0, visits: 0, treatments: 0 };
      const failed = [];
      // Within one file, the first row that mentions someone creates them; the rest attach to that same person.
      const clientByKey = new Map();
      const patientByKey = new Map();

      for (const row of rows) {
        const parsed = row.parsed ?? {};
        const proposed = row.proposed ?? {};
        // A tally and a cache entry only become real once the row's SAVEPOINT has committed. A row that inserted a
        // client and then failed on its visit has had that client rolled back: counting it would overstate what was
        // written, and caching its id would hand the next row of the same person an id that no longer exists.
        const rowWritten = { clients: 0, patients: 0, visits: 0, treatments: 0 };
        const rowReused = { clients: 0, patients: 0, visits: 0, treatments: 0 };
        const rowCache = [];
        try {
          // Each row in its own savepoint: one failing row rolls back to here instead of poisoning the whole
          // transaction, which is what "one bad line must not cost the other 3,999" actually requires.
          await withSavepoint(async () => {
            // ── the person ──
            let clientId = null;
            if (parsed.client?.name) {
              // The key the review step worked out over the WHOLE file (utils: groupClients); fileGroupKey is the
              // fallback for an import reviewed before that existed.
              const groupKey = proposed.client_key ?? fileGroupKey(parsed.client);
              clientId = groupKey ? clientByKey.get(groupKey) ?? null : null;
              if (!clientId && groupKey) {
                // A commit runs in batches of ROW_BUDGET rows and the cache above only lives for one of them. Without
                // this, the second batch could not see the person the first batch created from a row that names them
                // by nothing but a name, and wrote them again.
                const earlier = await sql`
                  SELECT clinic_client_id FROM clinic_import_rows
                  WHERE import_id = ${importId} AND provider_id = ${providerId}
                    AND clinic_client_id IS NOT NULL AND proposed->>'client_key' = ${groupKey}
                  LIMIT 1
                `;
                clientId = earlier[0]?.clinic_client_id ?? null;
              }
              if (!clientId) {
                clientId = await findClient(providerId, parsed.client);
                if (clientId) rowReused.clients += 1;
              }
              if (!clientId) {
                const inserted = await sql`
                  INSERT INTO clinic_clients (
                    provider_id, name, doc_type, doc_number, phone, email, address, notes, balance_note,
                    source, import_id, created_by_user_id
                  ) VALUES (
                    ${providerId}, ${parsed.client.name}, ${parsed.client.doc_type ?? null},
                    ${parsed.client.doc_number ?? null}, ${parsed.client.phone ?? null},
                    ${parsed.client.email ?? null}, ${parsed.client.address ?? null}, ${parsed.client.notes ?? null},
                    ${parsed.client.balance_note ?? null}, 'import', ${importId}, ${userId}
                  )
                  RETURNING id
                `;
                clientId = inserted[0].id;
                rowWritten.clients += 1;
              }
              if (groupKey) rowCache.push([clientByKey, groupKey, clientId]);
            }

            // ── the animal ──
            let patientId = null;
            if (parsed.patient?.name) {
              const cacheKey = `${clientId ?? "none"}|${String(parsed.patient.name).trim().toLowerCase()}`;
              patientId = patientByKey.get(cacheKey) ?? null;
              if (!patientId) {
                patientId = await findPatient(providerId, clientId, parsed.patient);
                if (patientId) rowReused.patients += 1;
              }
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
                rowWritten.patients += 1;
              }
              rowCache.push([patientByKey, cacheKey, patientId]);
            }

            // Without an animal there is nowhere to hang a history, so the row stops here with its person saved.
            let visitId = null;
            let treatmentId = null;
            if (patientId) {
              if (parsed.visit?.visit_date) {
                // The same animal, the same day: the clinic's own export says this consultation once. Re-importing
                // the file, or a second commit, must not add it again.
                const existing = await sql`
                  SELECT id FROM clinic_visits
                  WHERE provider_id = ${providerId} AND patient_id = ${patientId}
                    AND visit_date = ${parsed.visit.visit_date} AND deleted_at IS NULL
                  LIMIT 1
                `;
                if (existing.length > 0) {
                  visitId = existing[0].id;
                  rowReused.visits += 1;
                } else {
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
                  rowWritten.visits += 1;
                }
              }
              if (parsed.treatment?.name) {
                const kind = parsed.treatment.kind ?? "other";
                const existing = await sql`
                  SELECT id FROM clinic_treatments
                  WHERE provider_id = ${providerId} AND patient_id = ${patientId}
                    AND lower(trim(name)) = ${String(parsed.treatment.name).trim().toLowerCase()}
                    AND given_on IS NOT DISTINCT FROM ${parsed.treatment.given_on ?? null}
                    AND deleted_at IS NULL
                  LIMIT 1
                `;
                if (existing.length > 0) {
                  treatmentId = existing[0].id;
                  rowReused.treatments += 1;
                } else {
                  const inserted = await sql`
                    INSERT INTO clinic_treatments (
                      provider_id, patient_id, visit_id, kind, vaccine_key, name, given_on, next_due_on, lot, notes,
                      source, import_id, created_by_user_id
                    ) VALUES (
                      ${providerId}, ${patientId}, ${visitId}, ${kind},
                      ${kind === "vaccine" ? proposed.vaccine_key ?? null : null}, ${parsed.treatment.name},
                      ${parsed.treatment.given_on ?? null}, ${parsed.treatment.next_due_on ?? null},
                      ${parsed.treatment.lot ?? null}, ${parsed.treatment.notes ?? null}, 'import', ${importId},
                      ${userId}
                    )
                    RETURNING id
                  `;
                  treatmentId = inserted[0].id;
                  rowWritten.treatments += 1;
                }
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
          });
          for (const kind of Object.keys(written)) {
            written[kind] += rowWritten[kind];
            reused[kind] += rowReused[kind];
          }
          for (const [cache, key, value] of rowCache) cache.set(key, value);
        } catch (rowError) {
          // One bad line must not cost the vet the rest of the file. The savepoint above has already rolled this
          // row's own writes back, so the transaction is still usable for the next one.
          console.error("[clinic import] row failed", {
            importId,
            row: row.row_number,
            code: rowError?.code ?? null,
            message: rowError?.message,
          });
          failed.push({ row: row.row_number, reason: rowFailureReason(rowError) });
          await sql`
            UPDATE clinic_import_rows SET status = 'failed', updated_at = now()
            WHERE id = ${row.id} AND provider_id = ${providerId}
          `;
        }
      }

      const remaining = Math.max(0, (pending[0]?.n ?? 0) - rows.length);
      const done = remaining === 0;
      const nothingWrote = Object.values(written).every((n) => n === 0) && Object.values(reused).every((n) => n === 0);
      const status = !done ? "committing" : failed.length > 0 && nothingWrote ? "failed" : "committed";

      const updated = await sql`
        UPDATE clinic_imports SET
          status = ${status},
          counts = counts || (${JSON.stringify({ written, reused, failed: failed.length, remaining })}::text)::jsonb,
          committed_at = CASE WHEN ${done} THEN now() ELSE committed_at END,
          committing_at = CASE WHEN ${done} THEN NULL ELSE committing_at END,
          committed_by_user_id = ${userId},
          error = ${failed.length > 0 ? `${failed.length} row(s) could not be imported` : null},
          updated_at = now()
        WHERE id = ${importId} AND provider_id = ${providerId}
        RETURNING *
      `;

      return Response.json({ import: updated[0], written, reused, failed, remaining, done });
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
