import { useQuery } from "@tanstack/react-query";

/**
 * Daily carousel allowance for one pet's day (migration 0181): what the viewer may still add.
 * Everyone may post 1 photo + 1 video a day; the day's "lucky" users up to 4 items (any mix).
 * The server is the source of truth (GET /api/posts/video-eligibility?pet_id=…, which POST
 * /api/posts re-checks), so a failed fetch returns null = "unknown" and never blocks posting.
 *
 * Returns the query; `data` is `{ lucky, allowance }` where allowance is
 * `{ lucky, limit, used, photos, videos, remaining, can_post_photo, can_post_video, next_slot }`
 * (or null when the server could not say, e.g. an older server).
 */
export function fetchDailyAllowance(petId) {
  const url = petId
    ? `/api/posts/video-eligibility?pet_id=${encodeURIComponent(petId)}`
    : "/api/posts/video-eligibility";
  return fetch(url).then(async (res) => {
    if (!res.ok) return null;
    const data = await res.json();
    return {
      lucky: data?.lucky === true || (data?.lucky === undefined && data?.eligible === true),
      // An older server only answered `eligible` (= may post a video today).
      videoAllowed: data?.video_allowed === true || data?.eligible === true,
      legacy: data?.video_allowed === undefined,
      allowance: data?.allowance ?? null,
    };
  });
}

export function useDailyAllowance(petId) {
  return useQuery({
    queryKey: ["daily-allowance", petId],
    enabled: !!petId,
    queryFn: () => fetchDailyAllowance(petId).catch(() => null),
    // Create / delete invalidate this key (hooks/useFeedPosts.js); the lucky draw only changes at midnight.
    staleTime: 60 * 1000,
  });
}

/** Can the viewer add anything else to today's post? Unknown (null) → false (the prompt stays as it was). */
export function canAddToToday(allowance) {
  return !!(allowance && allowance.remaining > 0 && (allowance.can_post_photo || allowance.can_post_video));
}
