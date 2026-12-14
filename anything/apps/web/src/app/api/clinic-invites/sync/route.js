import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { pickLocale } from "@/app/api/utils/rateLimit";
import { clinicInvitesUnavailable, copyClinicHistory, isMissingClinicInvites } from "@/app/api/utils/clinicInvites";

// The clinics linked to one of MY pets (migration 0215).
//   POST   { petId }                    bring what those clinics wrote since the last time; writes nothing twice
//   DELETE { patientId, removeCopies }  unlink one. With removeCopies ("this was not my pet") the records that came
//                                       from that clinic leave the pet too; my own stay. The clinic keeps its file.
function failed(error, verb) {
  if (isMissingClinicInvites(error)) return clinicInvitesUnavailable();
  console.error(`[${verb} /api/clinic-invites/sync] Error:`, error.message);
  return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}

async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const userId = await resolveUserId(session.user.id);
    if (userId === null) return Response.json({ error: "User profile not found" }, { status: 404 });
    const petId = Number((await request.json().catch(() => null))?.petId);
    if (!Number.isInteger(petId) || petId <= 0) return Response.json({ error: "petId is required" }, { status: 400 });

    const clinics = await withSavepoint(async () => {
      const links = await sql`
        SELECT l.patient_id, l.provider_id, pr.name AS clinic_name, l.linked_at
        FROM clinic_patient_links l LEFT JOIN providers pr ON pr.id = l.provider_id
        WHERE l.pet_id = ${petId} AND l.owner_user_id = ${userId} AND l.unlinked_at IS NULL
        ORDER BY l.linked_at, l.id`;
      const lang = pickLocale(request, null);
      const out = [];
      for (const link of links) {
        const copied = await copyClinicHistory({ userId, patientId: link.patient_id, lang });
        if (copied) out.push({ ...link, ...copied });
      }
      return out;
    });
    return Response.json({ clinics });
  } catch (error) {
    return failed(error, "POST");
  }
}

async function DELETE(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const userId = await resolveUserId(session.user.id);
    if (userId === null) return Response.json({ error: "User profile not found" }, { status: 404 });
    const body = (await request.json().catch(() => null)) ?? {};
    const patientId = Number(body.patientId);
    if (!Number.isInteger(patientId) || patientId <= 0) {
      return Response.json({ error: "patientId is required" }, { status: 400 });
    }
    // Only as the owner: the database also lets the clinic unlink, through its own route.
    const mine = await sql`
      SELECT 1 FROM clinic_patient_links
      WHERE patient_id = ${patientId} AND owner_user_id = ${userId} AND unlinked_at IS NULL`;
    if (mine.length === 0) return Response.json({ error: "Not linked" }, { status: 404 });
    const [{ outcome }] = await withSavepoint(
      () => sql`SELECT app_clinic_patient_unlink(${patientId}, ${body.removeCopies === true}) AS outcome`,
    );
    if (outcome.result !== "ok") return Response.json({ error: "Not linked" }, { status: 404 });
    return Response.json({ ok: true, removed: outcome.removed, pet_created: outcome.pet_created });
  } catch (error) {
    return failed(error, "DELETE");
  }
}

const wrappedPOST = withRequestContext(POST);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedPOST as POST, wrappedDELETE as DELETE };
