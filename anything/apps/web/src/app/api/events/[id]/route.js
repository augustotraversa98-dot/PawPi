import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { invalidNumberResponse } from "@/app/api/utils/invalidNumber";
import { readClientInteger } from "@/lib/decimal";
import { moderationResponse } from "@/app/api/utils/moderateText";
import { withNumericCoords, validCoord, toCoord } from "@/app/api/utils/eventCoords";

// /api/events/[id] — one event (Wave 7 ticket 2.74).
//   GET    — detail + attendee_count + the caller's my_rsvp (RLS events_read scopes it).
//   PATCH  — host edits / cancels their own event (RLS events_update is host-only → others touch zero).
//   DELETE — host soft-deletes (sets deleted_at) their own event.
//
// DB is porsager's tagged-template `sql`.
async function GET(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = await resolveUserId(session.user.id);
    if (!userId) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }
    // Same visibility as the list: never a soft-deleted or moderated-away event, nor one whose host
    // the caller blocked (or who blocked them).
    const rows = await sql`
      SELECT
        e.*, up.username AS host_username,
        NULLIF(BTRIM(up.full_name), '') AS host_name,
        up.avatar_url AS host_avatar,
        (e.host_user_id = ${userId}) AS is_host,
        (SELECT COUNT(*) FROM event_rsvps r WHERE r.event_id = e.id AND r.status = 'going') AS attendee_count,
        (SELECT r.status FROM event_rsvps r WHERE r.event_id = e.id AND r.user_profile_id = ${userId}) AS my_rsvp,
        (SELECT r.calendar_event_id FROM event_rsvps r WHERE r.event_id = e.id AND r.user_profile_id = ${userId}) AS my_calendar_event_id,
        hp.id AS host_pet_id, hp.name AS host_pet_name, hp.avatar_url AS host_pet_avatar
      FROM events e
      JOIN user_profiles up ON up.id = e.host_user_id
      -- The organizer's pet: the one on the host's own RSVP, else their first pet (events carry no pet).
      LEFT JOIN LATERAL (
        SELECT p.id, p.name, p.avatar_url FROM pets p
        WHERE p.owner_user_id = e.host_user_id
        ORDER BY (p.id = (
          SELECT r.pet_id FROM event_rsvps r
          WHERE r.event_id = e.id AND r.user_profile_id = e.host_user_id
        )) DESC NULLS LAST, p.created_at ASC
        LIMIT 1
      ) hp ON true
      WHERE e.id = ${params.id}
        AND e.deleted_at IS NULL
        AND e.hidden_at IS NULL
        AND (e.status = 'published' OR e.host_user_id = ${userId})
        AND NOT app_user_is_blocked(${userId}, e.host_user_id)
    `;
    if (rows.length === 0) {
      return Response.json({ error: "Event not found" }, { status: 404 });
    }
    // Who is going, with the pet they bring (their RSVP pet, else their first pet). Blocked pairs are left out.
    const attendees = await sql`
      SELECT
        r.user_profile_id AS user_id,
        up.username,
        NULLIF(BTRIM(up.full_name), '') AS name,
        up.avatar_url AS avatar,
        ap.name AS pet_name,
        ap.avatar_url AS pet_avatar
      FROM event_rsvps r
      JOIN user_profiles up ON up.id = r.user_profile_id
      LEFT JOIN LATERAL (
        SELECT p.name, p.avatar_url FROM pets p
        WHERE p.owner_user_id = r.user_profile_id
        ORDER BY (p.id = r.pet_id) DESC NULLS LAST, p.created_at ASC
        LIMIT 1
      ) ap ON true
      WHERE r.event_id = ${params.id}
        AND r.status = 'going'
        AND NOT app_user_is_blocked(${userId}, r.user_profile_id)
      ORDER BY (r.user_profile_id = ${rows[0].host_user_id}) DESC, r.created_at ASC
      LIMIT 200
    `;
    return Response.json({ event: withNumericCoords(rows[0]), attendees });
  } catch (error) {
    console.error("[GET /api/events/[id]] Error:", error.message);
    return Response.json({ error: "Failed to load event" }, { status: 500 });
  }
}

async function PATCH(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = await resolveUserId(session.user.id);
    if (!userId) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }
    const body = (await request.json()) ?? {};
    const {
      title,
      description,
      starts_at,
      ends_at,
      lat,
      lng,
      location_name,
      address,
      cover_image_url,
      status,
    } = body;
    const capacity = readClientInteger(body.capacity);
    if (capacity.invalid) return invalidNumberResponse(request, "whole_number_invalid", "capacity");
    if (status !== undefined && !["published", "cancelled"].includes(status)) {
      return Response.json({ error: "Invalid status" }, { status: 400 });
    }
    if (title !== undefined && !String(title).trim()) {
      return Response.json({ error: "Title cannot be empty" }, { status: 400 });
    }
    // An edit goes through the same checks as a new event (text moderation, real coordinates).
    const blocked = moderationResponse(title, description, location_name);
    if (blocked) return blocked;
    const latNum = toCoord(lat);
    const lngNum = toCoord(lng);
    if (!validCoord(latNum, 90) || !validCoord(lngNum, 180)) {
      return Response.json({ error: "Invalid lat/lng" }, { status: 400 });
    }
    // COALESCE keeps unspecified fields. RLS events_update (host-only) scopes the row; a non-host
    // updates ZERO → 404.
    const updated = await sql`
      UPDATE events SET
        title = COALESCE(${title ?? null}, title),
        description = COALESCE(${description ?? null}, description),
        starts_at = COALESCE(${starts_at ?? null}, starts_at),
        ends_at = COALESCE(${ends_at ?? null}, ends_at),
        lat = COALESCE(${latNum}, lat),
        lng = COALESCE(${lngNum}, lng),
        location_name = COALESCE(${location_name ?? null}, location_name),
        address = COALESCE(${address ?? null}, address),
        cover_image_url = COALESCE(${cover_image_url ?? null}, cover_image_url),
        capacity = COALESCE(${capacity.value}, capacity),
        status = COALESCE(${status ?? null}, status),
        updated_at = now()
      WHERE id = ${params.id} AND host_user_id = ${userId}
      RETURNING *
    `;
    if (updated.length === 0) {
      return Response.json(
        { error: "Event not found or not authorized" },
        { status: 404 },
      );
    }
    return Response.json({ event: withNumericCoords(updated[0]) });
  } catch (error) {
    console.error("[PATCH /api/events/[id]] Error:", error.message);
    return Response.json({ error: "Failed to update event" }, { status: 500 });
  }
}

async function DELETE(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = await resolveUserId(session.user.id);
    if (!userId) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }
    const deleted = await sql`
      UPDATE events SET deleted_at = now(), updated_at = now()
      WHERE id = ${params.id} AND host_user_id = ${userId} AND deleted_at IS NULL
      RETURNING id
    `;
    if (deleted.length === 0) {
      return Response.json(
        { error: "Event not found or not authorized" },
        { status: 404 },
      );
    }
    return Response.json({ ok: true });
  } catch (error) {
    console.error("[DELETE /api/events/[id]] Error:", error.message);
    return Response.json({ error: "Failed to delete event" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedGET as GET, wrappedPATCH as PATCH, wrappedDELETE as DELETE };
