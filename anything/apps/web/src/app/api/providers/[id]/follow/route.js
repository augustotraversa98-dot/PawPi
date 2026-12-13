import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { withRateLimit } from "@/app/api/utils/rateLimit";
import { bizNotifyBody } from "@/app/api/utils/notify";
import { safeNotify } from "@/app/api/utils/notify";

// /api/providers/[id]/follow — a signed-in pet owner follows / unfollows a provider (ticket 2.92).
//   • GET    → { following, followersCount } for the current user + this provider.
//   • POST   → follow (idempotent). Returns { following: true, followersCount }.
//   • DELETE → unfollow. Returns { following: false, followersCount }.
//
// DEGRADE CLEANLY: the provider_follows table (migration 0083) is hand-applied to Supabase AFTER
// this code deploys, so every read/write treats a missing table (Postgres undefined_table, 42P01)
// as "not following / 0 followers" and NEVER 500s — the button just no-ops until the table exists.
// RLS (0083): a user writes ONLY their own follow rows; reads are any-authed (edge table only).

const UNDEFINED_TABLE = "42P01";
const isMissingTable = (e) => e?.code === UNDEFINED_TABLE;

// 404-guard a non-integer id BEFORE it reaches SQL (route hard-lesson).
const isIntId = (v) => /^\d+$/.test(String(v));

async function requireCaller(session, providerId) {
  if (!session?.user?.id) return { error: "Unauthorized", status: 401 };
  if (!isIntId(providerId)) return { error: "Provider not found", status: 404 };
  const userId = await resolveUserId(session.user.id);
  if (userId === null) return { error: "User profile not found", status: 404 };
  return { userId };
}

// PERF (following a business took ~1.8 s, Dec 2026): each handler is now ONE statement. It used to be exists-check,
// write, then a separate count, each a round trip to sa-east-1 (~130 ms, twice that for a statement the connection
// has not prepared yet). The count is read in the same statement as the write; a statement does not see its own
// insert/delete, so the row it added or removed is counted in by hand.

async function GET(request, { params }) {
  try {
    const gate = await requireCaller(await auth(), params.id);
    if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });
    const providerId = params.id;
    try {
      const [row] = await sql`
        SELECT
          EXISTS (
            SELECT 1 FROM provider_follows WHERE follower_user_id = ${gate.userId} AND provider_id = ${providerId}
          ) AS following,
          (SELECT COUNT(*)::int FROM provider_follows WHERE provider_id = ${providerId}) AS followers_count
      `;
      return Response.json({ following: !!row?.following, followersCount: row?.followers_count ?? 0 });
    } catch (e) {
      if (isMissingTable(e)) return Response.json({ following: false, followersCount: 0 }); // pre-migration
      throw e;
    }
  } catch (e) {
    console.error("[GET /api/providers/[id]/follow] Error:", e?.message);
    return Response.json({ error: "Failed to load follow state" }, { status: 500 });
  }
}

async function POST(request, { params }) {
  try {
    const gate = await requireCaller(await auth(), params.id);
    if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });
    const providerId = params.id;

    // The provider must exist (the FK target): the insert only selects from the provider row, so an unknown id inserts
    // nothing and answers provider_exists = false → 404. The owner comes back too, for the notification below.
    let row;
    try {
      [row] = await sql`
        WITH prov AS (
          SELECT id, owner_user_profile_id FROM providers WHERE id = ${providerId} LIMIT 1
        ), ins AS (
          INSERT INTO provider_follows (follower_user_id, provider_id)
          SELECT ${gate.userId}, id FROM prov
          ON CONFLICT (follower_user_id, provider_id) DO NOTHING
          RETURNING id
        )
        SELECT
          EXISTS (SELECT 1 FROM prov) AS provider_exists,
          (SELECT owner_user_profile_id FROM prov) AS owner_id,
          EXISTS (SELECT 1 FROM ins) AS inserted,
          (SELECT COUNT(*)::int FROM provider_follows WHERE provider_id = ${providerId})
            + (SELECT COUNT(*)::int FROM ins) AS followers_count
      `;
    } catch (e) {
      // Pre-migration: accept the tap as a no-op so the UI never errors; it re-syncs once
      // the table exists (the button reverts to "Follow" on the next GET).
      if (isMissingTable(e)) {
        return Response.json({ following: false, followersCount: 0, pending: true });
      }
      throw e;
    }
    if (!row?.provider_exists) {
      return Response.json({ error: "Provider not found" }, { status: 404 });
    }

    // ENGAGEMENT NOTIFICATION (BN2 biz_follow, IN_APP_ONLY — a bell, never a push). Only on a
    // genuinely NEW follow (ON CONFLICT DO NOTHING returns no row on a re-follow), so a repeat
    // tap doesn't re-notify. Owner-only per the catalog (the owner read above, so no second
    // lookup); safeNotify skips the actor and never throws. actor = the follower.
    if (row.inserted) {
      await safeNotify({
        recipient: row.owner_id ?? null,
        actor: gate.userId,
        type: "biz_follow",
        subjectRef: String(providerId),
        body: bizNotifyBody({ kind: "follow" }),
      });
    }

    return Response.json({ following: true, followersCount: row.followers_count ?? 0 });
  } catch (e) {
    console.error("[POST /api/providers/[id]/follow] Error:", e?.message);
    return Response.json({ error: "Failed to follow provider" }, { status: 500 });
  }
}

async function DELETE(request, { params }) {
  try {
    const gate = await requireCaller(await auth(), params.id);
    if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });
    const providerId = params.id;

    let row;
    try {
      [row] = await sql`
        WITH del AS (
          DELETE FROM provider_follows
          WHERE follower_user_id = ${gate.userId} AND provider_id = ${providerId}
          RETURNING id
        )
        SELECT
          (SELECT COUNT(*)::int FROM provider_follows WHERE provider_id = ${providerId})
            - (SELECT COUNT(*)::int FROM del) AS followers_count
      `;
    } catch (e) {
      if (isMissingTable(e)) {
        return Response.json({ following: false, followersCount: 0, pending: true });
      }
      throw e;
    }

    return Response.json({ following: false, followersCount: Math.max(0, row?.followers_count ?? 0) });
  } catch (e) {
    console.error("[DELETE /api/providers/[id]/follow] Error:", e?.message);
    return Response.json({ error: "Failed to unfollow provider" }, { status: 500 });
  }
}

// PP3: the WRITE handlers are additionally wrapped with withRateLimit (utils/rateLimit)
// — a shared, DB-backed fixed-window counter. Reads are never limited.
const wrappedGET = withRequestContext(GET, { deferCommit: true });
const wrappedPOST = withRequestContext(withRateLimit("follow_toggle", POST));
const wrappedDELETE = withRequestContext(withRateLimit("follow_toggle", DELETE));
export { wrappedGET as GET, wrappedPOST as POST, wrappedDELETE as DELETE };
