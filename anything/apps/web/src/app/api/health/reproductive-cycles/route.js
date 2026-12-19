// /api/health/reproductive-cycles — estrus/heat-cycle tracking (project thread "Design estrus cycle
// tracking feature"). Mirrors /api/pet-vaccinations: owner OR an active FAMILY grantee may read/write;
// the row always anchors to the pet's OWNER (resolvePetLogOwner). No caregiver access (same as
// vaccines/vet_appointments) — this is a vet-relevant record, not a daily log.

import sql from "@/app/api/utils/sql";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { withLoggedByNames } from "@/app/api/utils/loggedBy";

const SIGNS_MAX = 10;

function sanitizeSigns(signs) {
  if (!Array.isArray(signs)) return [];
  return [...new Set(signs.map((s) => String(s).trim()).filter(Boolean))].slice(0, SIGNS_MAX);
}

// GET /api/health/reproductive-cycles?petId=... — every cycle for the pet, newest first.
async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const ownerUserId = await resolveUserId(session.user.id);
    if (ownerUserId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const { searchParams } = new URL(request.url);
    const petId = searchParams.get("petId");
    if (!petId) {
      return Response.json({ error: "petId is required" }, { status: 400 });
    }

    const cycles = await sql`
      SELECT c.*
      FROM pet_reproductive_cycles c
      WHERE c.pet_id = ${petId}
        AND c.owner_user_id = (
          SELECT p.owner_user_id FROM pets p
          WHERE p.id = ${petId} AND (p.owner_user_id = ${ownerUserId} OR app_user_has_pet_family(p.id))
        )
        AND c.deleted_at IS NULL
      ORDER BY c.start_date DESC, c.created_at DESC
    `;

    const cycleIds = cycles.map((c) => c.id);
    const notesByCycle = new Map(cycleIds.map((id) => [id, []]));
    if (cycleIds.length > 0) {
      const notes = await sql`
        SELECT * FROM pet_reproductive_cycle_notes
        WHERE cycle_id = ANY (${cycleIds})
        ORDER BY created_at ASC
      `;
      for (const note of await withLoggedByNames(notes)) {
        notesByCycle.get(note.cycle_id)?.push(note);
      }
    }

    return Response.json({
      cycles: (await withLoggedByNames(cycles)).map((c) => ({ ...c, notes: notesByCycle.get(c.id) || [] })),
    });
  } catch (error) {
    console.error("[GET /api/health/reproductive-cycles] Error:", error?.message);
    return Response.json({ error: "Failed to fetch cycles" }, { status: 500 });
  }
}

// POST — log the start of a new cycle. startDate is the only required field; signs and an optional
// first note come from the same "when did it start" sheet (one step, per CLAUDE.md "remove friction").
async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const ownerUserId = await resolveUserId(session.user.id);
    if (ownerUserId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const body = await request.json();
    const { petId, startDate, signs, note } = body;
    if (!petId) {
      return Response.json({ error: "petId is required" }, { status: 400 });
    }
    if (!startDate) {
      return Response.json({ error: "startDate is required" }, { status: 400 });
    }

    const access = await resolvePetLogOwner(ownerUserId, petId, {
      familyPolicy: { table: "pet_reproductive_cycles", policy: "pet_reproductive_cycles_family_all" },
    });
    if (access.error) {
      return access.code
        ? Response.json({ error: access.error, code: access.code }, { status: access.status })
        : Response.json({ error: "Pet not found" }, { status: 404 });
    }

    const rows = await sql`
      INSERT INTO pet_reproductive_cycles (pet_id, owner_user_id, start_date, signs)
      VALUES (${petId}, ${access.ownerUserId}, ${startDate}, ${sanitizeSigns(signs)})
      RETURNING *
    `;
    const cycle = rows[0];

    if (note && String(note).trim()) {
      await sql`
        INSERT INTO pet_reproductive_cycle_notes (cycle_id, pet_id, owner_user_id, body, author_role)
        VALUES (${cycle.id}, ${petId}, ${access.ownerUserId}, ${String(note).trim()}, 'owner')
      `;
    }

    return Response.json({ cycle }, { status: 201 });
  } catch (error) {
    console.error("[POST /api/health/reproductive-cycles] Error:", error?.message);
    return Response.json({ error: "Failed to create cycle" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
