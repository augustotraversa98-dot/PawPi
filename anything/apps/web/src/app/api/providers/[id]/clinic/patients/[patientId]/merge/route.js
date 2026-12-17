import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { clinicUnavailableResponse, isMissingClinicTable } from "@/app/api/utils/clinicFile";

// POST /api/providers/[id]/clinic/patients/[patientId]/merge { patient_id } — the two are one animal, entered twice. A
// person says so; the importer never does.
//
// The whole history goes to one of them, which fills its blanks with what the other knew, and the other leaves the list
// (soft, so nothing is destroyed). The one that stays is this one, unless only the other is in its owner's PawPi: a pet
// somebody has in their app never loses its file. Two that are both in PawPi are two people's, and are not joined.

async function POST(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const userId = await resolveUserId(session.user.id);
    if (userId === null) return Response.json({ error: "User profile not found" }, { status: 404 });
    await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);
    const providerId = params.id;
    const body = await request.json().catch(() => ({}));
    const ids = [Number(params.patientId), Number(body.patient_id)];
    if (ids.some((id) => !Number.isInteger(id) || id <= 0) || ids[0] === ids[1]) {
      return Response.json({ error: "patient_invalid", code: "patient_invalid" }, { status: 400 });
    }
    try {
      // An import of this clinic must not be writing to either of them meanwhile.
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`clinic_import:${Number(providerId)}`}))`;
      const found = await sql`
        SELECT id, client_id, pet_id FROM clinic_patients
        WHERE id = ANY(${ids}::int[]) AND provider_id = ${providerId} AND deleted_at IS NULL ORDER BY id FOR UPDATE`;
      if (found.length < 2) {
        return Response.json({ error: "patient_not_found", code: "patient_not_found" }, { status: 404 });
      }
      if (found.every((one) => one.pet_id)) {
        return Response.json({ error: "both_in_pawpi", code: "both_in_pawpi" }, { status: 409 });
      }
      const [here, there] = ids.map((id) => found.find((one) => one.id === id));
      const [keep, gone] = there.pet_id ? [there, here] : [here, there];

      // The same consultation or dose written on both is kept once.
      await sql`
        UPDATE clinic_visits v SET deleted_at = now(), updated_at = now()
        WHERE v.patient_id = ${gone.id} AND v.provider_id = ${providerId} AND v.deleted_at IS NULL AND EXISTS (
          SELECT 1 FROM clinic_visits k WHERE k.patient_id = ${keep.id} AND k.deleted_at IS NULL AND k.visit_date = v.visit_date
            AND (k.reason, k.exam, k.diagnosis, k.plan, k.notes, k.internal_notes)
                IS NOT DISTINCT FROM (v.reason, v.exam, v.diagnosis, v.plan, v.notes, v.internal_notes))`;
      await sql`
        UPDATE clinic_treatments t SET deleted_at = now(), updated_at = now()
        WHERE t.patient_id = ${gone.id} AND t.provider_id = ${providerId} AND t.deleted_at IS NULL AND EXISTS (
          SELECT 1 FROM clinic_treatments k WHERE k.patient_id = ${keep.id} AND k.deleted_at IS NULL AND lower(k.name) = lower(t.name)
            AND (k.kind, k.given_on, k.lot, k.notes, k.internal_notes)
                IS NOT DISTINCT FROM (t.kind, t.given_on, t.lot, t.notes, t.internal_notes))`;
      await sql`
        UPDATE clinic_patient_alerts a SET deleted_at = now()
        WHERE a.patient_id = ${gone.id} AND a.provider_id = ${providerId} AND a.deleted_at IS NULL AND EXISTS (
          SELECT 1 FROM clinic_patient_alerts k WHERE k.patient_id = ${keep.id} AND k.deleted_at IS NULL AND k.kind = a.kind
            AND lower(btrim(k.name)) = lower(btrim(a.name)))`;

      await sql`UPDATE clinic_visits SET patient_id = ${keep.id}, updated_at = now() WHERE patient_id = ${gone.id} AND provider_id = ${providerId} AND deleted_at IS NULL`;
      await sql`UPDATE clinic_treatments SET patient_id = ${keep.id}, updated_at = now() WHERE patient_id = ${gone.id} AND provider_id = ${providerId} AND deleted_at IS NULL`;
      await sql`UPDATE clinic_patient_alerts SET patient_id = ${keep.id} WHERE patient_id = ${gone.id} AND provider_id = ${providerId} AND deleted_at IS NULL`;
      await sql`
        UPDATE clinic_appointments SET patient_id = ${keep.id}, client_id = coalesce(${keep.client_id}, client_id), updated_at = now()
        WHERE patient_id = ${gone.id} AND provider_id = ${providerId} AND deleted_at IS NULL`;
      await sql`
        UPDATE clinic_patients k SET
          client_id = coalesce(k.client_id, g.client_id), species = coalesce(k.species, g.species),
          species_key = coalesce(k.species_key, g.species_key), breed = coalesce(k.breed, g.breed),
          sex = coalesce(nullif(k.sex, 'unknown'), g.sex), birth_date = coalesce(k.birth_date, g.birth_date),
          weight_kg = coalesce(k.weight_kg, g.weight_kg), colour = coalesce(k.colour, g.colour),
          microchip_id = coalesce(k.microchip_id, g.microchip_id), neutered = coalesce(k.neutered, g.neutered),
          external_ref = coalesce(k.external_ref, g.external_ref), notes = coalesce(k.notes, g.notes),
          internal_notes = nullif(concat_ws(E'\\n', k.internal_notes, nullif(g.internal_notes, k.internal_notes)), ''), updated_at = now()
        FROM clinic_patients g WHERE k.id = ${keep.id} AND g.id = ${gone.id} AND k.provider_id = ${providerId}`;
      // It died only if nothing says it was alive afterwards (a death is often written with just its month).
      await sql`
        UPDATE clinic_patients k SET deceased_on = g.deceased_on, deceased_note = coalesce(k.deceased_note, g.deceased_note)
        FROM clinic_patients g WHERE k.id = ${keep.id} AND g.id = ${gone.id} AND k.provider_id = ${providerId}
          AND k.deceased_on IS NULL AND g.deceased_on IS NOT NULL
          AND g.deceased_on + interval '1 month' >= greatest(k.birth_date,
            (SELECT max(visit_date) FROM clinic_visits WHERE patient_id = k.id AND deleted_at IS NULL),
            (SELECT max(given_on) FROM clinic_treatments WHERE patient_id = k.id AND deleted_at IS NULL))`;
      await sql`
        UPDATE clinic_patients SET deleted_at = now(), updated_at = now() WHERE id = ${gone.id} AND provider_id = ${providerId}`;
      return Response.json({ patient_id: keep.id });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[POST /api/providers/[id]/clinic/patients/[patientId]/merge] Error:", error.message);
    return Response.json({ error: "Failed to join the two" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
