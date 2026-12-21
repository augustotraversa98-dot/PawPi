import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";

// /api/pets/[id]/care-ring — the daily "Care Ring" (unit E1, docs/pet-owner-engagement.md).
//
// The ring is a VISUALIZATION over logs that already exist — it derives, it does not duplicate.
// Three segments for the owner-timezone day:
//   • Walk   = >=1 walk logged today            (health_walk_logs.start_time)
//   • Moment = today's daily moment/post posted (posts.is_daily_update + post_date)
//   • Care   = >=1 care action today            (food / medical-care / wellness / photo-check log)
// ring_closed = all three. The derived state is written into pet_care_days (E0); the source logs are
// never copied. Rest/vacation mode: a per-day rest_day flag (POST set_rest) + a pause range
// (pet_streaks.paused_until, POST set_pause) — a rest/paused day NEVER breaks the ring or the streak.
//
// STREAK vs. RING (0231): the flame (pet_streaks.current_count) advances on ANY of walk/moment/care OR
// a like/comment that day (see engagedDone below) — it no longer requires the full 3-segment ring to
// close. ring_closed itself still means all three, unchanged; only what triggers app_advance_care_streak
// changed. Pack/household streaks (0097/0105) still require the full close — not touched.
//
// OWNER-TZ DAY: resolved server-side as COALESCE(user_profiles.timezone,'America/Buenos_Aires'); the
// current day is (now() AT TIME ZONE tz)::date, and every source is matched with
// (ts AT TIME ZONE tz)::date = day. A ?day=YYYY-MM-DD override keeps it deterministically testable.
//
// DEGRADE CLEANLY: pet_care_days / pet_streaks (migration 0094) are hand-applied to Supabase AFTER
// this deploys. The derivation reads only pre-existing tables, so the ring still reflects real logs
// pre-migration; only the persistence + rest/pause read are wrapped in a SAVEPOINT and treat a missing
// table (42P01) as "not persisted / no rest / not paused" — never a 500.

const UNDEFINED_TABLE = "42P01";
const UNDEFINED_FUNCTION = "42883";
// Pre-migration a missing E0 table (0094) OR the E2 streak helpers (0095) both mean "degrade to
// derived-only" rather than 500.
const isMissingSchema = (e) => e?.code === UNDEFINED_TABLE || e?.code === UNDEFINED_FUNCTION;
const isMissingTable = (e) => e?.code === UNDEFINED_TABLE;
const INSUFFICIENT_PRIV = "42501"; // RLS denial (a caregiver write on a pre-0102 DB) → degrade, not 500
const REPAIR_WINDOW_MS = 48 * 60 * 60 * 1000;
const isIntId = (v) => /^\d+$/.test(String(v));
const isDayStr = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ""));
const toDayStr = (v) =>
  v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? null : String(v).slice(0, 10);

// Resolve caller + verify pet ACCESS (owner OR an active caregiver — E13, the shared ring). Returns
// { ownerUserId (the PET's owner, the ring's storage/tz anchor), petId, tz, today, role } or { error }.
// A solo owner is unchanged: the owner branch resolves exactly as before. The caregiver branch reuses
// 0049's app_user_has_pet_access (any active grantee) and reads the pet's owner via 0049 pets_grantee_read;
// if that function is absent (pre-0049) the caller simply isn't a caregiver → 404 (never a 500).
async function requirePetAccess(session, petIdRaw) {
  if (!session?.user?.id) return { error: "Unauthorized", status: 401 };
  if (!isIntId(petIdRaw)) return { error: "Pet not found", status: 404 };
  const callerId = await resolveUserId(session.user.id);
  if (callerId === null) return { error: "User profile not found", status: 404 };

  const petId = parseInt(petIdRaw, 10);
  // Owner check and the owner's timezone/today in ONE round trip (the common path): every awaited statement is a
  // cross-region flight (~130-170 ms), and this used to be two.
  const [owned] = await sql`
    SELECT COALESCE(up.timezone, 'America/Buenos_Aires') AS tz,
           (now() AT TIME ZONE COALESCE(up.timezone, 'America/Buenos_Aires'))::date AS today
    FROM pets p
    LEFT JOIN user_profiles up ON up.id = p.owner_user_id
    WHERE p.id = ${petId} AND p.owner_user_id = ${callerId}
    LIMIT 1
  `;
  if (owned) {
    return { ownerUserId: callerId, petId, tz: owned.tz, today: toDayStr(owned.today), role: "owner" };
  }
  // Active caregiver? app_user_has_pet_access keys off current_app_user_id() (= callerId).
  let hasAccess = false;
  try {
    await withSavepoint(async () => {
      const [r] = await sql`SELECT app_user_has_pet_access(${petId}) AS ok`;
      hasAccess = !!r?.ok;
    });
  } catch (e) {
    if (!isMissingSchema(e)) throw e; // pre-0049 → not a caregiver
  }
  if (!hasAccess) return { error: "Pet not found", status: 404 };
  const [p] = await sql`SELECT owner_user_id FROM pets WHERE id = ${petId} LIMIT 1`;
  if (!p) return { error: "Pet not found", status: 404 };
  const ownerUserId = p.owner_user_id;
  const role = "caregiver";

  const [prof] = await sql`
    SELECT COALESCE(timezone, 'America/Buenos_Aires') AS tz,
           (now() AT TIME ZONE COALESCE(timezone, 'America/Buenos_Aires'))::date AS today
    FROM user_profiles WHERE id = ${ownerUserId}
  `;
  return { ownerUserId, petId, tz: prof.tz, today: toDayStr(prof.today), role };
}

// Derive the three ring segments + engagedDone for (pet, owner, day, tz). Prefers the SHARED derivation
// (app_pet_ring_segments, E13/0102, broadened in 0231 with a 4th engaged_done column — counts EVERY
// contributor's logs by pet_id so any caregiver's walk/moment/care fills the shared segment); degrades to
// the owner-scoped inline derivation when the function is absent (pre-0102). For a household of one the
// two are identical. engagedDone (0231): did the OWNER like/comment on anything today — post_paws/
// post_barks have no pet_id, so it's owner-scoped like care_done's health-log checks, not pet-scoped.
// It feeds ONLY the streak-advance decision in GET below, never ring_closed (the 3-segment visual is
// unchanged — walk/moment/care still have to be logged to close the ring itself).
async function deriveSegments(petId, ownerUserId, tz, day) {
  let shared = null;
  try {
    await withSavepoint(async () => {
      const [d] = await sql`SELECT * FROM app_pet_ring_segments(${petId}, ${tz}, ${day}::date)`;
      if (d) {
        shared = {
          walkDone: !!d.walk_done,
          momentDone: !!d.moment_done,
          careDone: !!d.care_done,
          engagedDone: !!d.engaged_done,
        };
      }
    });
  } catch (e) {
    if (e?.code !== UNDEFINED_FUNCTION) throw e; // only a missing function degrades to owner-scoped
  }
  if (shared) {
    return { ...shared, ringClosed: shared.walkDone && shared.momentDone && shared.careDone };
  }
  return deriveSegmentsOwnerScoped(petId, ownerUserId, tz, day);
}

// Owner-scoped fallback (pre-0102) — the original derivation, filtered by owner_user_id.
async function deriveSegmentsOwnerScoped(petId, ownerUserId, tz, day) {
  const [d] = await sql`
    SELECT
      EXISTS (
        SELECT 1 FROM health_walk_logs w
        WHERE w.pet_id = ${petId} AND w.owner_user_id = ${ownerUserId}
          AND (w.start_time AT TIME ZONE ${tz})::date = ${day}::date
      ) AS walk_done,
      EXISTS (
        SELECT 1 FROM posts p
        WHERE p.pet_id = ${petId} AND p.is_daily_update = true
          AND p.post_date = ${day}::date
      ) AS moment_done,
      (
        EXISTS (SELECT 1 FROM health_food_logs f
          WHERE f.pet_id = ${petId} AND f.owner_user_id = ${ownerUserId}
            AND (f.logged_at AT TIME ZONE ${tz})::date = ${day}::date)
        OR EXISTS (SELECT 1 FROM health_medical_care_logs m
          WHERE m.pet_id = ${petId} AND m.owner_user_id = ${ownerUserId}
            AND (m.given_at AT TIME ZONE ${tz})::date = ${day}::date)
        OR EXISTS (SELECT 1 FROM health_wellness_logs wl
          WHERE wl.pet_id = ${petId} AND wl.owner_user_id = ${ownerUserId}
            AND (wl.logged_at AT TIME ZONE ${tz})::date = ${day}::date)
        OR EXISTS (SELECT 1 FROM health_photo_checks pc
          WHERE pc.pet_id = ${petId} AND pc.owner_user_id = ${ownerUserId}
            AND (pc.created_at AT TIME ZONE ${tz})::date = ${day}::date)
        -- A completed Quick Check (general check) with >=1 observation is a care action
        -- (QC-C / 0119). Guard: an all-empty completion (no status, no notes) must NOT
        -- fill the ring. Kept in sync with app_pet_ring_segments (0119).
        OR EXISTS (SELECT 1 FROM health_general_checks gc
          WHERE gc.pet_id = ${petId} AND gc.owner_user_id = ${ownerUserId}
            AND (gc.logged_at AT TIME ZONE ${tz})::date = ${day}::date
            AND (
              gc.eyes_status IS NOT NULL OR gc.ears_status IS NOT NULL
              OR gc.teeth_status IS NOT NULL OR gc.skin_fur_status IS NOT NULL
              OR gc.paws_status IS NOT NULL OR gc.face_status IS NOT NULL
              OR gc.mood IS NOT NULL OR gc.energy IS NOT NULL
              OR (gc.notes IS NOT NULL AND gc.notes <> '')
            ))
      ) AS care_done,
      (
        EXISTS (SELECT 1 FROM post_paws pw
          WHERE pw.user_id = ${ownerUserId} AND (pw.created_at AT TIME ZONE ${tz})::date = ${day}::date)
        OR EXISTS (SELECT 1 FROM post_barks pb
          WHERE pb.user_id = ${ownerUserId} AND (pb.created_at AT TIME ZONE ${tz})::date = ${day}::date)
      ) AS engaged_done
  `;
  const walkDone = !!d.walk_done;
  const momentDone = !!d.moment_done;
  const careDone = !!d.care_done;
  const engagedDone = !!d.engaged_done;
  return { walkDone, momentDone, careDone, engagedDone, ringClosed: walkDone && momentDone && careDone };
}

async function GET(request, { params }) {
  try {
    const session = await auth();
    const { searchParams } = new URL(request.url);
    const gate = await requirePetAccess(session, params.id);
    if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

    const { ownerUserId, petId, tz, today, role } = gate;
    const dayParam = searchParams.get("day");
    const day = isDayStr(dayParam) ? dayParam : today;

    const seg = await deriveSegments(petId, ownerUserId, tz, day);
    // The streak keeps its flame for ANY app action today, not only a fully closed ring (Tats,
    // 2026-12-19) — walk/moment/care already cover posting + logging; engagedDone adds likes/comments
    // (0231). Computed from the SAME round trip as the other segments — no extra query on this hot path.
    const anyActionDone = seg.walkDone || seg.momentDone || seg.careDone || seg.engagedDone;

    // Persist the derived state + read rest/pause. Wrapped in a SAVEPOINT so a pre-migration
    // missing table degrades to "derived only" instead of poisoning the request transaction.
    let restDay = false;
    let pausedUntil = null;
    let persisted = false;
    let streak = null;
    try {
      await withSavepoint(async () => {
        // These statements are QUEUED together (one round trip instead of three or four): Postgres runs them
        // in the order they are sent on this connection, so the streak read still sees the advance. If one
        // fails, the savepoint is aborted and the first error (the one that caused it) is what rejects.
        const queued = [
          sql`
          INSERT INTO pet_care_days
            (pet_id, owner_user_id, day, walk_done, moment_done, care_done, ring_closed, updated_at)
          VALUES
            (${petId}, ${ownerUserId}, ${day}::date, ${seg.walkDone}, ${seg.momentDone},
             ${seg.careDone}, ${seg.ringClosed}, now())
          ON CONFLICT (pet_id, day) DO UPDATE SET
            walk_done = EXCLUDED.walk_done,
            moment_done = EXCLUDED.moment_done,
            care_done = EXCLUDED.care_done,
            ring_closed = EXCLUDED.ring_closed,
            updated_at = now()
          RETURNING rest_day
        `,
        ];
        // On any action (not just a closed ring), advance the streak (E2) — idempotent; freezes
        // bridge missed days; rest/pause never counts as a miss. The helper is the single source
        // of truth for streak math.
        if (anyActionDone) {
          queued.push(sql`SELECT app_advance_care_streak(${petId}, ${ownerUserId}, ${day}::date)`);
        }
        queued.push(sql`
          SELECT current_count, longest_count, freezes_available, paused_until,
                 pre_reset_count, reset_at
          FROM pet_streaks WHERE pet_id = ${petId}
        `);
        const results = await Promise.all(queued);
        const [row] = results[0];
        restDay = !!row?.rest_day;
        const [st] = results[results.length - 1];
        pausedUntil = toDayStr(st?.paused_until ?? null);
        if (st) {
          streak = {
            current_count: st.current_count,
            longest_count: st.longest_count,
            freezes_available: st.freezes_available,
            repair_available:
              st.reset_at != null &&
              st.pre_reset_count != null &&
              Date.now() - new Date(st.reset_at).getTime() < REPAIR_WINDOW_MS,
          };
        }
        persisted = true;
      });
    } catch (e) {
      // A missing table/fn degrades; so does an RLS denial for a caregiver on a pre-0102 DB (the
      // pet_care_days/pet_streaks caregiver policies aren't applied yet) — derived-only, never a 500.
      if (!isMissingSchema(e) && e?.code !== INSUFFICIENT_PRIV) throw e;
    }

    // E7 pack streaks + E14 family streak: on close, advance any shared "pack" flames where the partner
    // also closed today, and the household flame IF every one of the owner's dogs closed today (and they
    // opted in; no-op for a single-dog / not-opted-in household). Neither result feeds the response, so
    // both are queued on ONE savepoint (one round trip instead of two) the same way the persist step above
    // queues its statements. They degrade together on a missing pre-migration helper (0097/0105 absent) —
    // idempotent per (pet, day) / (owner, day), so a transient degrade is just caught up by the next close.
    if (seg.ringClosed) {
      try {
        await withSavepoint(async () => {
          await Promise.all([
            sql`SELECT app_advance_pack_streaks(${petId}, ${ownerUserId}, ${day}::date)`,
            sql`SELECT app_advance_household_streak(${ownerUserId}, ${day}::date)`,
          ]);
        });
      } catch (e) {
        if (!isMissingSchema(e)) throw e;
      }
    }

    const paused = pausedUntil != null && pausedUntil >= day;
    return Response.json({
      day,
      tz,
      walk_done: seg.walkDone,
      moment_done: seg.momentDone,
      care_done: seg.careDone,
      ring_closed: seg.ringClosed,
      rest_day: restDay,
      paused,
      paused_until: pausedUntil,
      streak,
      persisted,
      role, // 'owner' | 'caregiver' (E13 shared ring)
    });
  } catch (error) {
    console.error("[GET /api/pets/[id]/care-ring] ERROR:", error.message);
    return Response.json({ error: "Failed to load care ring" }, { status: 500 });
  }
}

async function POST(request, { params }) {
  try {
    const session = await auth();
    const gate = await requirePetAccess(session, params.id);
    if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });
    const { ownerUserId, petId, today } = gate;

    const body = await request.json().catch(() => ({}));
    const action = body?.action;

    if (action === "set_rest") {
      const day = isDayStr(body.day) ? body.day : today;
      const restDay = body.rest_day !== false; // default true
      try {
        await withSavepoint(async () => {
          await sql`
            INSERT INTO pet_care_days (pet_id, owner_user_id, day, rest_day, updated_at)
            VALUES (${petId}, ${ownerUserId}, ${day}::date, ${restDay}, now())
            ON CONFLICT (pet_id, day) DO UPDATE SET rest_day = ${restDay}, updated_at = now()
          `;
        });
      } catch (e) {
        if (!isMissingTable(e)) throw e;
        return Response.json(
          { error: "Rest days aren't available yet", degraded: true },
          { status: 503 },
        );
      }
      return Response.json({ day, rest_day: restDay });
    }

    if (action === "set_pause") {
      // paused_until: a YYYY-MM-DD (inclusive) or null to clear the pause.
      const pausedUntil = body.paused_until === null ? null : isDayStr(body.paused_until) ? body.paused_until : null;
      try {
        await withSavepoint(async () => {
          await sql`
            INSERT INTO pet_streaks (pet_id, owner_user_id, paused_until, updated_at)
            VALUES (${petId}, ${ownerUserId}, ${pausedUntil}::date, now())
            ON CONFLICT (pet_id) DO UPDATE SET paused_until = ${pausedUntil}::date, updated_at = now()
          `;
        });
      } catch (e) {
        if (!isMissingTable(e)) throw e;
        return Response.json(
          { error: "Pause isn't available yet", degraded: true },
          { status: 503 },
        );
      }
      return Response.json({ paused_until: pausedUntil });
    }

    if (action === "repair_streak") {
      // One-tap restore of a fresh reset (~48h window). Gentle, no paywall (E2).
      let streak = null;
      try {
        await withSavepoint(async () => {
          const [row] = await sql`
            SELECT current_count, longest_count, freezes_available, pre_reset_count, reset_at
            FROM app_repair_care_streak(${petId}, ${ownerUserId})
          `;
          if (row) {
            streak = {
              current_count: row.current_count,
              longest_count: row.longest_count,
              freezes_available: row.freezes_available,
              repair_available:
                row.reset_at != null &&
                row.pre_reset_count != null &&
                Date.now() - new Date(row.reset_at).getTime() < REPAIR_WINDOW_MS,
            };
          }
        });
      } catch (e) {
        if (!isMissingSchema(e)) throw e;
        return Response.json({ error: "Streak repair isn't available yet", degraded: true }, { status: 503 });
      }
      return Response.json({ streak });
    }

    return Response.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    console.error("[POST /api/pets/[id]/care-ring] ERROR:", error.message);
    return Response.json({ error: "Failed to update care ring" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
