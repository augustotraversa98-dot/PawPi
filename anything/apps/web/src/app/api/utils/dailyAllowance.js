// Daily moment allowance — how many items a person may add to a pet's day, and of which kind.
//
// The daily moment is a small carousel. For each (author, pet, owner-local day):
//   • Everyone: ONE photo and ONE video, posted at any time of the day, in either order.
//     The second item joins the same day card, bumps it back to the top of the feed and is
//     shown first (newest first); the earlier item is one swipe away.
//   • "Lucky" users: up to FOUR items that day, any mix of photos and videos.
//
// Who is lucky (selection rule): a deterministic draw per (user, owner-local day), never stored:
//   sha256(`${userId}:${YYYY-MM-DD}`) → first 32 bits → mod 100 → lucky when < LUCKY_ROLLOUT_PCT.
// It is the same hash the old "daily video" lottery used (utils/videoEligibility.js), so:
//   • about LUCKY_ROLLOUT_PCT % of users are lucky on any given day (default 10 %);
//   • the set re-rolls every day, so no one is lucky (or unlucky) forever;
//   • the answer is stable all day long, and the screen (GET) and the post (POST) can never disagree;
//   • nobody can make themselves lucky: the client is never trusted, the server recomputes it.
//
// The database backs the ceiling: posts.daily_slot (1..4) + a UNIQUE (pet, author, day, slot) index
// (migration 0181), so a race or double tap can never create a 5th item or two items in one slot.

import sql from "@/app/api/utils/sql";
import { isVideoEligible, getRolloutPct } from "@/app/api/utils/videoEligibility";

export const STANDARD_DAILY_LIMIT = 2; // 1 photo + 1 video
export const LUCKY_DAILY_LIMIT = 4; // any mix
export const MAX_DAILY_SLOT = 4; // matches posts_daily_slot_check (0181)

/** Is this user one of the day's lucky users? Deterministic per (userId, YYYY-MM-DD). */
export function isLuckyDay(userId, dateStr, rolloutPct = getRolloutPct()) {
  if (userId == null || !dateStr) return false;
  return isVideoEligible(userId, String(dateStr).slice(0, 10), rolloutPct);
}

const isVideo = (item) => item?.media_type === "video";

/**
 * computeDailyAllowance(items, { lucky }) — pure.
 * `items` are the author's daily moments for this pet today: [{ media_type, daily_slot }].
 */
export function computeDailyAllowance(items, { lucky = false } = {}) {
  const list = Array.isArray(items) ? items : [];
  const videos = list.filter(isVideo).length;
  const photos = list.length - videos;
  const used = list.length;
  const limit = lucky ? LUCKY_DAILY_LIMIT : STANDARD_DAILY_LIMIT;
  const remaining = Math.max(0, limit - used);

  const canPhoto = remaining > 0 && (lucky || photos < 1);
  const canVideo = remaining > 0 && (lucky || videos < 1);

  // The lowest free slot (a deleted item frees its slot). Rows written before 0181 read as slot 1.
  const taken = new Set(list.map((i) => Number(i?.daily_slot) || 1));
  let nextSlot = null;
  if (remaining > 0) {
    for (let s = 1; s <= MAX_DAILY_SLOT; s += 1) {
      if (!taken.has(s)) {
        nextSlot = s;
        break;
      }
    }
  }

  return {
    lucky: !!lucky,
    limit,
    used,
    photos,
    videos,
    remaining: nextSlot == null ? 0 : remaining,
    can_post_photo: canPhoto && nextSlot != null,
    can_post_video: canVideo && nextSlot != null,
    next_slot: nextSlot,
  };
}

/**
 * Why a post of `mediaType` is refused, or null when it is allowed.
 * Codes are stable: the app maps them to friendly, translated messages.
 */
export function allowanceRefusal(allowance, mediaType) {
  if (!allowance || allowance.remaining <= 0 || allowance.next_slot == null) {
    return { code: "daily_limit_reached", error: "You've shared everything for today" };
  }
  if (mediaType === "video" && !allowance.can_post_video) {
    return { code: "daily_video_used", error: "Today's video is already posted" };
  }
  if (mediaType !== "video" && !allowance.can_post_photo) {
    return { code: "daily_photo_used", error: "Today's photo is already posted" };
  }
  return null;
}

/**
 * The author's daily moments for this pet on this day. `to_jsonb(p) ->> 'daily_slot'` reads the
 * slot when migration 0181 is applied and NULL (→ slot 1) before it, without ever failing on a
 * missing column.
 */
export async function loadDailyItems(petId, userId, dateStr) {
  const rows = await sql`
    SELECT p.id, p.media_type, (to_jsonb(p) ->> 'daily_slot')::int AS daily_slot
    FROM posts p
    WHERE p.pet_id = ${petId}
      AND p.user_id = ${userId}
      AND p.is_daily_update = true
      AND p.post_date = ${dateStr}
  `;
  return Array.isArray(rows) ? rows : [];
}

/** loadDailyItems + computeDailyAllowance for (author, pet, day). */
export async function getDailyAllowance(petId, userId, dateStr) {
  const items = await loadDailyItems(petId, userId, dateStr);
  return computeDailyAllowance(items, { lucky: isLuckyDay(userId, dateStr) });
}
