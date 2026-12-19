// /api/health/reproductive-cycles/[id] — correct one cycle already logged: adjust the start date
// (startDate), a single phase date (phaseDates, merged — only the keys sent change), mark it ended
// (endedAt), or delete it. Owner or an active family grantee, same ownership check as the
// vaccinations PATCH. Historia clínica's "Editar" is manual-only — never reachable from Voz.

import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";

async function PATCH(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const ownerUserId = await resolveUserId(session.user.id);
    if (ownerUserId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const { id } = await params;
    const body = (await request.json().catch(() => null)) ?? {};
    const { startDate, phaseDates, endedAt } = body;

    const [existing] = await sql`
      SELECT id FROM pet_reproductive_cycles c
      WHERE c.id = ${id}
        AND (c.owner_user_id = ${ownerUserId} OR app_user_has_pet_family(c.pet_id))
        AND c.deleted_at IS NULL
    `;
    if (!existing) {
      return Response.json({ error: "Cycle not found" }, { status: 404 });
    }

    const rows = await sql`
      UPDATE pet_reproductive_cycles
      SET
        start_date = CASE WHEN ${startDate === undefined} THEN start_date ELSE ${startDate}::date END,
        phase_dates = CASE WHEN ${phaseDates ? JSON.stringify(phaseDates) : null}::jsonb IS NULL
                        THEN phase_dates
                        ELSE phase_dates || ${phaseDates ? JSON.stringify(phaseDates) : null}::jsonb
                      END,
        ended_at = CASE WHEN ${endedAt === undefined} THEN ended_at ELSE ${endedAt || null} END,
        updated_at = now()
      WHERE id = ${id}
      RETURNING *
    `;
    return Response.json({ cycle: rows[0] });
  } catch (error) {
    console.error("[PATCH /api/health/reproductive-cycles/[id]] Error:", error?.message);
    return Response.json({ error: "Failed to update cycle" }, { status: 500 });
  }
}

async function DELETE(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const ownerUserId = await resolveUserId(session.user.id);
    if (ownerUserId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const { id } = await params;
    const deleted = await sql`
      UPDATE pet_reproductive_cycles
      SET deleted_at = now()
      WHERE id = ${id}
        AND (owner_user_id = ${ownerUserId} OR app_user_has_pet_family(pet_id))
        AND deleted_at IS NULL
      RETURNING id
    `;
    if (deleted.length === 0) {
      return Response.json({ error: "Cycle not found" }, { status: 404 });
    }
    return Response.json({ ok: true });
  } catch (error) {
    console.error("[DELETE /api/health/reproductive-cycles/[id]] Error:", error?.message);
    return Response.json({ error: "Failed to delete cycle" }, { status: 500 });
  }
}

const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedPATCH as PATCH, wrappedDELETE as DELETE };
