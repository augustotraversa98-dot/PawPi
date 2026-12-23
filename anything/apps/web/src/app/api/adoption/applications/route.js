import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { withRateLimit } from "@/app/api/utils/rateLimit";
import { bizNotifyBody } from "@/app/api/utils/notify";
import { notifyProviderTeam } from "@/app/api/utils/providerNotify";
import { isUnclaimedProvider, unclaimedProviderResponse } from "@/app/api/utils/providerClaim";

// /api/adoption/applications — the OWNER's adoption applications. Phase 2 ticket 2.12.
//
// GET  — the owner's own applications (with the applied-for dog + place). OWNER-context:
//        adoption_applications RLS (0038) scopes to applicant_owner_user_id = me.
// POST — APPLY to adopt a listing. Body: { listing_id, answers }. The route resolves the
//        listing's provider (so provider_id is set consistently for the shelter-staff RLS
//        branch + dashboard queue), then inserts the application AS the owner (RLS WITH CHECK:
//        applicant_owner_user_id = me). The 0038 partial unique index makes a second active
//        application for the same dog a clean 409.
//
// DB is porsager's tagged-template `sql` (SCHEMA_NOTES "neon→porsager").
async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = await resolveUserId(session.user.id);
    if (userId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const applications = await sql`
      SELECT
        a.id, a.listing_id, a.provider_id, a.applicant_owner_user_id, a.answers,
        a.status, a.requested_placement, a.transferred_pet_id, a.created_at, a.updated_at,
        l.name AS listing_name, l.breed AS listing_breed, l.placement_type AS listing_placement_type,
        l.photo_urls AS listing_photo_urls,
        p.name AS provider_name
      FROM adoption_applications a
      LEFT JOIN adoptable_listings l ON l.id = a.listing_id
      LEFT JOIN providers p ON p.id = a.provider_id
      WHERE a.applicant_owner_user_id = ${userId}
      ORDER BY a.created_at DESC, a.id DESC
    `;

    return Response.json({ applications });
  } catch (error) {
    console.error("[GET /api/adoption/applications] Error:", error?.message);
    return Response.json({ error: "Failed to fetch applications" }, { status: 500 });
  }
}

async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = await resolveUserId(session.user.id);
    if (userId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const body = (await request.json()) ?? {};
    const { listing_id, answers } = body;
    if (!listing_id) {
      return Response.json({ error: "listing_id is required" }, { status: 400 });
    }
    // Foster-vs-adopt intent (ticket 2.57) — optional; only 'adopt'|'foster' allowed.
    const requestedPlacement = ["adopt", "foster"].includes(body.requested_placement)
      ? body.requested_placement
      : null;

    // Resolve the listing — it must be an AVAILABLE listing of a PUBLISHED place (RLS lets an
    // authed owner read exactly those, so a draft/pending/adopted listing reads as NOT FOUND).
    const listingRows = await sql`
      SELECT l.id, l.provider_id, l.status, p.claim_status
      FROM adoptable_listings l
      LEFT JOIN providers p ON p.id = l.provider_id
      WHERE l.id = ${listing_id}
    `;
    if (listingRows.length === 0) {
      return Response.json({ error: "Listing not available" }, { status: 404 });
    }
    const listing = listingRows[0];
    if (isUnclaimedProvider(listing)) {
      return unclaimedProviderResponse(request, "request");
    }
    if (listing.status !== "available") {
      return Response.json(
        { error: "This dog is no longer available to adopt" },
        { status: 409 },
      );
    }

    // ONE application per (applicant, listing) — ANY status, including declined (ticket 2.95).
    // The 0038 partial unique index only blocks a NON-declined duplicate, so after a shelter
    // DECLINES an application the DB would let the same owner re-apply for the same dog (a
    // confirmed prod bug: a 2nd 201 for the same declined listing). Guard it at the route: if
    // the owner already has ANY application for this listing, reject with a clean 409 the client
    // can show — no re-apply after a decline. (No DB/index change; the browse button already
    // reflects this via my_application_status.)
    const existing = await sql`
      SELECT status FROM adoption_applications
      WHERE applicant_owner_user_id = ${userId} AND listing_id = ${listing.id}
      LIMIT 1
    `;
    if (existing.length > 0) {
      return Response.json(
        {
          error: "You already have an application for this dog",
          already_applied: true,
          status: existing[0].status,
        },
        { status: 409 },
      );
    }

    // Insert the application AS the owner (RLS WITH CHECK: applicant_owner_user_id = me). The
    // partial unique index (0038) is the race-safety net behind the guard above → clean 409.
    let created;
    try {
      created = await sql`
        INSERT INTO adoption_applications
          (listing_id, provider_id, applicant_owner_user_id, answers, status, requested_placement)
        VALUES (
          ${listing.id}, ${listing.provider_id}, ${userId},
          ${sql.json(answers ?? {})}, 'submitted', ${requestedPlacement}
        )
        RETURNING *
      `;
    } catch (e) {
      if (e?.code === "23505") {
        return Response.json(
          { error: "You already have an application for this dog" },
          { status: 409 },
        );
      }
      throw e;
    }

    // PROVIDER NOTIFICATION (BN2 biz_adoption_application) — the shelter's team learns of a
    // new applicant. actor = the applicant so no one self-notifies; scoped to the listing's
    // provider (never leaks across shelters).
    await notifyProviderTeam({
      providerId: listing.provider_id,
      actor: userId,
      type: "biz_adoption_application",
      subjectRef: created[0].id,
      body: bizNotifyBody({ kind: "adoption_application", listing_id: listing.id }),
    });

    return Response.json({ application: created[0] }, { status: 201 });
  } catch (error) {
    console.error("[POST /api/adoption/applications] Error:", error?.message);
    return Response.json({ error: "Failed to submit application" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(withRateLimit("adoption_application_create", POST));
export { wrappedGET as GET, wrappedPOST as POST };
