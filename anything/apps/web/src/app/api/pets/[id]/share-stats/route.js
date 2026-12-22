import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";

// GET /api/pets/[id]/share-stats?day=<YYYY-MM-DD>
//
// REAL stats for the share-card deck (unit E4, docs/pet-owner-engagement.md). Owner-scoped; every
// number is derived from the pet's own logs — NEVER fabricated. A card with a 0/absent stat degrades
// to a clean empty state on the client (no fake counts). The streak reads pet_streaks (E0/E2) and
// degrades cleanly pre-migration (missing table → null) so the deck still renders.
//
// Returns: { pet:{id,name,handle,avatar_url}, streak:{current,longest}|null, walks_this_week,
//            moments_total, day }.

const UNDEFINED_TABLE = "42P01";
const isMissingTable = (e) => e?.code === UNDEFINED_TABLE;
const isIntId = (v) => /^\d+$/.test(String(v));
const isDayStr = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ""));
const toDayStr = (v) =>
  v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? null : String(v).slice(0, 10);

async function GET(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isIntId(params.id)) {
      return Response.json({ error: "Pet not found" }, { status: 404 });
    }
    const ownerUserId = await resolveUserId(session.user.id);
    if (ownerUserId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }
    const petId = parseInt(params.id, 10);

    const { searchParams } = new URL(request.url);
    const dayParam = searchParams.get("day");

    // `pet` and `prof` don't depend on each other — pipeline them into one round trip instead
    // of two (same pattern as care-ring's owner-check batching; see docs/perf-audit-2026-10-23.md).
    const [petRows, [prof]] = await Promise.all([
      sql`
        SELECT id, name, handle, avatar_url FROM pets
        WHERE id = ${petId} AND owner_user_id = ${ownerUserId} LIMIT 1
      `,
      sql`
        SELECT COALESCE(timezone, 'America/Buenos_Aires') AS tz,
               (now() AT TIME ZONE COALESCE(timezone, 'America/Buenos_Aires'))::date AS today
        FROM user_profiles WHERE id = ${ownerUserId}
      `,
    ]);
    if (petRows.length === 0) {
      return Response.json({ error: "Pet not found" }, { status: 404 });
    }
    const pet = petRows[0];
    const tz = prof.tz;
    const day = isDayStr(dayParam) ? dayParam : toDayStr(prof.today);

    // The two plain counts don't depend on each other — pipeline them into one round trip.
    // (The streak and care-recap reads below each need their own SAVEPOINT, and the codebase
    // has no precedent for running two SAVEPOINTs concurrently on one transaction, so those stay
    // sequential rather than guessing at an unproven interleaving.)
    const [[walkRow], [momentRow]] = await Promise.all([
      // Walks in the last 7 owner-tz days (inclusive of `day`).
      sql`
        SELECT count(*)::int AS n FROM health_walk_logs
        WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId}
          AND (start_time AT TIME ZONE ${tz})::date > ${day}::date - 7
          AND (start_time AT TIME ZONE ${tz})::date <= ${day}::date
      `,
      sql`
        SELECT count(*)::int AS n FROM posts
        WHERE pet_id = ${petId} AND is_daily_update = true
      `,
    ]);

    // Streak (E0/E2) — degrade cleanly if the table isn't applied yet.
    let streak = null;
    try {
      await withSavepoint(async () => {
        const [st] = await sql`
          SELECT current_count, longest_count FROM pet_streaks WHERE pet_id = ${petId}
        `;
        if (st) streak = { current: st.current_count, longest: st.longest_count };
      });
    } catch (e) {
      if (!isMissingTable(e)) throw e;
    }

    // Monthly care recap (E10): the share of this month's elapsed owner-tz days on which the ring
    // closed. REAL completion only — degrades cleanly (missing pet_care_days → null, no fake number).
    let careRecap = null;
    try {
      await withSavepoint(async () => {
        const [r] = await sql`
          WITH bounds AS (
            SELECT date_trunc('month', ${day}::date)::date AS month_start,
                   ${day}::date AS today
          )
          SELECT
            (SELECT month_start FROM bounds) AS month_start,
            ((SELECT today FROM bounds) - (SELECT month_start FROM bounds) + 1)::int AS days_elapsed,
            (SELECT count(*) FROM pet_care_days cd, bounds b
              WHERE cd.pet_id = ${petId} AND cd.ring_closed = true
                AND cd.day >= b.month_start AND cd.day <= b.today)::int AS ring_closed_days
        `;
        if (r) {
          const daysElapsed = Number(r.days_elapsed || 0);
          const closed = Number(r.ring_closed_days || 0);
          careRecap = {
            month: toDayStr(r.month_start),
            days_elapsed: daysElapsed,
            ring_closed_days: closed,
            percent: daysElapsed > 0 ? Math.round((closed / daysElapsed) * 100) : 0,
          };
        }
      });
    } catch (e) {
      if (!isMissingTable(e)) throw e;
    }

    return Response.json({
      day,
      pet: { id: pet.id, name: pet.name, handle: pet.handle, avatar_url: pet.avatar_url },
      streak,
      walks_this_week: walkRow.n,
      moments_total: momentRow.n,
      care_recap: careRecap,
    });
  } catch (error) {
    console.error("[GET /api/pets/[id]/share-stats] ERROR:", error.message);
    return Response.json({ error: "Failed to load share stats" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
