import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import sql from "@/app/api/utils/sql";
import { ownerTodayFrom, utcTodayStr } from "@/app/api/utils/ownerLocalDay";
import { getDailyAllowance, isLuckyDay } from "@/app/api/utils/dailyAllowance";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";

/**
 * GET /api/posts/video-eligibility
 *
 * Tells the client whether the current user may post a video TODAY (the daily
 * "lucky user" video moment). Server-authoritative and deterministic — the same
 * answer the POST /api/posts enforcement uses, so the UI and the gate never
 * disagree. This is a hint for the UI only; the real gate is the POST re-check.
 *
 * Daily carousel (migration 0181): every user may now post 1 photo + 1 video a day, and the day's
 * "lucky" users (the same deterministic draw) up to 4 items. The response keeps `eligible` (= lucky
 * today) so installed builds that read it keep their old, truthful behaviour, and adds:
 *
 * Query params:
 * - pet_id (optional): also return what the caller may still add to THIS pet's day.
 *
 * Returns:
 * - eligible: Boolean — legacy: true when the user is one of today's lucky users
 * - lucky: Boolean — same value, current name
 * - video_allowed: true — everyone may post a video now (within the daily allowance)
 * - allowance: (with pet_id) { lucky, limit, used, photos, videos, remaining,
 *              can_post_photo, can_post_video, next_slot } — utils/dailyAllowance.js
 * - date: The owner-local "today" the answer is computed for (YYYY-MM-DD)
 */
async function GET(request) {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Resolve the owner key (user_profiles.id) from the auth user id — the same
    // identity isVideoEligible is keyed on everywhere.
    const userId = await resolveUserId(session.user.id);

    if (userId == null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    // Owner-local today (AUDIT_2026-09 A-10) so eligibility is answered for the same day
    // POST /api/posts will stamp. Falls back to UTC today if the lookup is unavailable.
    let date = utcTodayStr();
    try {
      const rows = await sql`
        SELECT (now() AT TIME ZONE COALESCE(timezone, 'America/Buenos_Aires'))::date AS local_today
        FROM user_profiles WHERE id = ${userId}
      `;
      date = ownerTodayFrom(rows?.[0]);
    } catch {
      // keep the UTC fallback
    }

    const lucky = isLuckyDay(userId, date);

    // Optional: the caller's remaining allowance for one pet's day. Only for a pet they own or are
    // an active household member of; anything else simply gets no allowance (never an error, the
    // composer must always open).
    let allowance = null;
    const rawPetId = new URL(request.url).searchParams.get("pet_id");
    if (rawPetId) {
      const access = await resolvePetLogOwner(userId, rawPetId, { allowCaregiver: true });
      if (!access.error) {
        allowance = await getDailyAllowance(Number(rawPetId), userId, date);
      }
    }

    return Response.json({ eligible: lucky, lucky, video_allowed: true, allowance, date });
  } catch (error) {
    console.error(
      "[GET /api/posts/video-eligibility] ERROR:",
      error.message,
    );
    return Response.json(
      { error: "Failed to check video eligibility" },
      { status: 500 },
    );
  }
}

// RLS R1-rollout: identity-scoped wrapper (docs/rls-hardening.md). Handler body
// is unchanged — only its DB connection is now request-scoped.
const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
