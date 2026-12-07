import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { isBlockedBetween } from "@/app/api/utils/moderation";
import { pushForOwnerNotification } from "@/app/api/utils/ownerNotifications";
import { sightingBody, toLocale } from "@/app/api/utils/lostAlertCopy";

// Report a sighting on a lost pet (ticket 2.48). Any authed user can submit; RLS pins the
// reporter to the caller and requires the report to be active. On success, best-effort notify
// the report owner.

async function POST(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = await resolveUserId(session.user.id);
    if (!userId) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }
    const reportId = parseInt(params.id);
    const body = (await request.json().catch(() => ({}))) ?? {};
    const note = (body.note || "").trim() || null;
    const lat = body.lat == null || body.lat === "" ? null : Number(body.lat);
    const lng = body.lng == null || body.lng === "" ? null : Number(body.lng);
    const photoUrl = body.photoUrl || null;

    if (!note && lat == null && !photoUrl) {
      return Response.json({ error: "Add a note, location, or photo" }, { status: 400 });
    }

    // A blocked pair (either direction) cannot send sightings (they notify the report owner).
    const reportOwner = await sql`SELECT owner_user_id FROM lost_reports WHERE id = ${reportId} LIMIT 1`;
    if (reportOwner.length > 0 && (await isBlockedBetween(userId, reportOwner[0].owner_user_id))) {
      return Response.json({ error: "You can't interact with this user" }, { status: 403 });
    }

    let created;
    try {
      // Savepoint: the RLS WITH CHECK failure handled below would otherwise abort the request
      // transaction, so the friendly 404 became a 500 at COMMIT.
      created = await withSavepoint(() => sql`
        INSERT INTO lost_sightings (lost_report_id, reporter_user_id, lat, lng, note, photo_url)
        VALUES (${reportId}, ${userId}, ${lat}, ${lng}, ${note}, ${photoUrl})
        RETURNING *
      `);
    } catch (e) {
      // RLS WITH CHECK fails (e.g. report not active) → friendly 404.
      if (String(e.message).match(/row-level security/i)) {
        return Response.json({ error: "This report is not accepting sightings" }, { status: 404 });
      }
      throw e;
    }

    // Best-effort: notify the report owner. Never blocks the sighting.
    try {
      const owner = await sql`SELECT app_recipient_locale(owner_user_id) AS locale, owner_user_id FROM lost_reports WHERE id = ${reportId}`;
      if (owner.length > 0 && owner[0].owner_user_id !== userId) {
        const [alert] = await sql`
          SELECT app_notify(${owner[0].owner_user_id}, ${userId}, 'lost_alert', ${String(reportId)},
            ${sightingBody(toLocale(owner[0].locale))}) AS id
        `;
        // Phone push (flag NOTIF_V2_ENABLED; owner prefs / quiet hours / cap) after the bell row.
        if (alert?.id != null) {
          await pushForOwnerNotification({
            recipient: owner[0].owner_user_id,
            type: "lost_alert",
            subjectRef: String(reportId),
          });
        }
      }
    } catch (notifyErr) {
      console.error("[lost-sightings] owner notify failed (non-blocking):", notifyErr.message);
    }

    return Response.json({ sighting: created[0] }, { status: 201 });
  } catch (error) {
    console.error("[POST /api/lost-reports/[id]/sightings] Error:", error.message);
    return Response.json({ error: "Failed to report sighting" }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
