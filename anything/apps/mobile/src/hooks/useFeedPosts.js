import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { computePostingStreak } from "@/utils/feedDelight";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { trackFunnel, trackFeature } from "@/telemetry/track";

// Posting streak for one pet (ticket 2.37). The server returns the pet's recent
// daily-post days; we compute the consecutive-day run against the VIEWER's local
// day so the boundary is the phone's, not the server's. 0 when none → no badge.
export function usePostingStreak(petId) {
  const today = getLocalPostDateString();
  const query = useQuery({
    queryKey: ["posts", "streak", petId],
    enabled: !!petId,
    queryFn: async () => {
      const response = await fetch(`/api/posts/streak?petId=${petId}`);
      if (!response.ok) throw new Error("Failed to load streak");
      const data = await response.json();
      return data.dailyPostDates || [];
    },
  });
  const streak = computePostingStreak(query.data || [], today);
  return { streak, isLoading: query.isLoading };
}

export function useFeedPosts(limit = 20, offset = 0) {
  // Scope the feed to the active pet so the backend can order it
  // Following-first then Suggested (web Prompt 4). With no active pet we omit
  // viewerPetId entirely and the backend serves its global fallback.
  const { data: currentPet, isLoading: loadingPet } = useCurrentPet();
  const viewerPetId = currentPet?.id ?? null;

  return useQuery({
    // viewerPetId is part of the key so switching pets refetches + re-scopes,
    // same as the other pet-scoped reads.
    queryKey: ["posts", "feed", limit, offset, viewerPetId],
    // Wait for the pets list: firing while it is still loading sent an UNSCOPED request
    // (no viewerPetId) whose result was thrown away the moment the pet resolved and the key
    // changed — a wasted call at every launch. (useFeedData already shows the loading state
    // while the pet loads, so there is no empty-feed flash.)
    enabled: !loadingPet,
    queryFn: async () => {
      const params = new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
      });
      if (viewerPetId != null) {
        params.set("viewerPetId", String(viewerPetId));
      }
      const response = await fetch(`/api/posts?${params.toString()}`);
      if (!response.ok) {
        throw new Error("Failed to fetch posts");
      }
      const data = await response.json();
      // Return in the order the endpoint sends (Following first, then
      // Suggested) — do NOT re-sort client-side.
      return data.posts;
    },
    // Perf audit 2026-10-23: was 0, which refetched on EVERY mount, pet-profile open and return from background
    // (5-6 requests after a 3 s app switch). Mutations invalidate this key explicitly, and a stale entry still
    // refetches on mount/focus once the window passes, so freshness is bounded, not lost.
    staleTime: 15 * 1000, // create/delete/caption mutations invalidate ["posts"] explicitly
    refetchOnMount: true,
    refetchOnWindowFocus: true,
  });
}

export function useCreatePost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (postData) => {
      const response = await fetch("/api/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(postData),
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        const err = new Error(error.error || "Failed to create post");
        // Daily carousel refusals carry a stable code (daily_photo_used, daily_video_used, daily_limit_reached, …).
        if (error.code) err.code = error.code;
        throw err;
      }

      return response.json();
    },
    onSuccess: (data) => {
      // Anonymous telemetry (never throws): activation / first_post (once per install) + feature.
      trackFunnel("activation", "first_post", { once: true });
      trackFeature("post");
      console.log(
        "[useCreatePost] Post created successfully, invalidating queries...",
      );

      // Optimistically add the new post to the cache
      queryClient.setQueriesData({ queryKey: ["posts", "feed"] }, (old) => {
        if (!old || !Array.isArray(old)) return [data.post];
        // Add new post to the beginning of the array
        return [data.post, ...old];
      });

      // Invalidate posts queries
      queryClient.invalidateQueries({ queryKey: ["posts"] });

      // The Getting-started "Share your first post" item reads stats.totalPosts
      // from the ["petProfile", …] cache (usePetSocialProfile). Without this the
      // count stayed stale and the item never ticked until an app restart.
      // Prefix-invalidate so every viewer-scoped entry re-syncs from the server.
      queryClient.invalidateQueries({ queryKey: ["petProfile"] });

      // IMPORTANT: Invalidate today's daily update query to unlock the Feed
      queryClient.invalidateQueries({ queryKey: ["today-daily-update"] });
      // Daily carousel: what is left to add today (1 photo + 1 video, up to 4 when lucky).
      queryClient.invalidateQueries({ queryKey: ["daily-allowance"] });

      // Memories / Wrapped read the pet's whole post history (5-min cache): a new moment is a milestone input.
      queryClient.invalidateQueries({ queryKey: ["pet-history"] });

      // Owner-level lock state (any owned pet posted today) — refresh so the
      // BeReal-style feed lock reflects the new post immediately.
      queryClient.invalidateQueries({ queryKey: ["owner-posted-today"] });

      // Discover tags other owners' tiles `locked` until the viewer has posted today — refetch so
      // taps open normally right after posting.
      queryClient.invalidateQueries({ queryKey: ["discover"] });

      // A daily moment fills the Care Ring's Moment segment — refresh it live (E1).
      if (data?.post?.pet_id != null) {
        queryClient.invalidateQueries({ queryKey: ["care-ring", data.post.pet_id] });
      }

      console.log("[useCreatePost] ✅ All queries invalidated");
    },
  });
}

// Delete the caller's own post (ticket 2.36). Owner-only is enforced server-side
// (DELETE /api/posts/[id] matches on user_id). On success we invalidate the feed
// AND the daily-lock queries so deleting today's daily reopens the composer.
export function useDeletePost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (postId) => {
      const response = await fetch(`/api/posts/${postId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to delete post");
      }

      return response.json();
    },
    onSuccess: (_data, postId) => {
      // Drop the post from any cached feed list immediately.
      queryClient.setQueriesData({ queryKey: ["posts", "feed"] }, (old) =>
        Array.isArray(old) ? old.filter((p) => p.id !== postId) : old,
      );
      queryClient.invalidateQueries({ queryKey: ["posts"] });
      // Keep the Getting-started post-count (stats.totalPosts, read from the
      // ["petProfile", …] cache) in sync after a delete too, mirroring create.
      queryClient.invalidateQueries({ queryKey: ["petProfile"] });
      // Deleting today's daily frees the slot — refresh the lock state so the
      // BeReal composer reopens for a re-upload.
      queryClient.invalidateQueries({ queryKey: ["today-daily-update"] });
      queryClient.invalidateQueries({ queryKey: ["owner-posted-today"] });
      // A deleted item frees its slot in today's carousel.
      queryClient.invalidateQueries({ queryKey: ["daily-allowance"] });
      // A deleted moment must leave Memories ("On this day") and Wrapped too.
      queryClient.invalidateQueries({ queryKey: ["pet-history"] });
      // Deleting today's moment re-locks Discover's tiles for this viewer.
      queryClient.invalidateQueries({ queryKey: ["discover"] });
      // (AUDIT A-24) Deleting today's moment must re-open the Care Ring's Moment
      // segment. The mutation only knows the post id, so invalidate the whole
      // ["care-ring"] prefix (cheap, day-/pet-scoped keys all match).
      queryClient.invalidateQueries({ queryKey: ["care-ring"] });
    },
  });
}

// Edit the caption of the caller's own post (ticket 2.65). Text only — the photo
// and daily-lock are untouched (the PATCH route enforces owner-only + caption-only).
export function useUpdatePostCaption() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ postId, caption }) => {
      const response = await fetch(`/api/posts/${postId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caption }),
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to update post");
      }

      return response.json();
    },
    onSuccess: (_data, { postId, caption }) => {
      // Reflect the new caption in any cached feed list immediately.
      queryClient.setQueriesData({ queryKey: ["posts", "feed"] }, (old) =>
        Array.isArray(old)
          ? old.map((p) => (p.id === postId ? { ...p, caption } : p))
          : old,
      );
      queryClient.invalidateQueries({ queryKey: ["posts"] });
      // The dog profile grid (["petProfile", …], usePetSocialProfile) holds its own copy of each moment: without
      // this, reopening an edited moment from the profile showed the old caption until a pull-to-refresh.
      queryClient.invalidateQueries({ queryKey: ["petProfile"] });
      // Memories shows captions too.
      queryClient.invalidateQueries({ queryKey: ["pet-history"] });
    },
  });
}

export function useTogglePaw(postId) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ isPawed }) => {
      const method = isPawed ? "DELETE" : "POST";
      const response = await fetch(`/api/posts/${postId}/paw`, {
        method,
        headers: { "Content-Type": "application/json" },
      });

      if (!response.ok) {
        throw new Error("Failed to toggle paw");
      }

      return response.json();
    },
    onMutate: async ({ isPawed }) => {
      // Cancel outgoing refetches for all posts queries
      await queryClient.cancelQueries({ queryKey: ["posts"] });

      // Snapshot all previous posts queries
      const previousQueries = queryClient.getQueriesData({
        queryKey: ["posts"],
      });

      // Optimistically update all posts queries. Fill flag and count move
      // TOGETHER from one place (feed polish #2), and the count is guarded so a
      // missing/zero base can never render an impossible "filled paw over 0".
      queryClient.setQueriesData({ queryKey: ["posts", "feed"] }, (old) => {
        if (!old || !Array.isArray(old)) return old;
        return old.map((post) => {
          if (post.id !== postId) return post;
          const base = post.paw_count ?? 0;
          return {
            ...post,
            user_has_pawed: !isPawed,
            paw_count: isPawed ? Math.max(0, base - 1) : base + 1,
          };
        });
      });

      return { previousQueries };
    },
    onError: (err, variables, context) => {
      // Rollback on error
      if (context?.previousQueries) {
        context.previousQueries.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
    },
    onSettled: () => {
      // Perf audit 2026-10-23: this used to invalidate the whole ["posts"] prefix, so EVERY paw tap refetched the
      // 20-post feed + the streak + the barks (and could flicker the count back if the refetch landed before the
      // write was visible). The optimistic update above already shows the result and onError rolls it back, so
      // only MARK the feed stale: the next mount/focus after its window reads the server's truth.
      queryClient.invalidateQueries({ queryKey: ["posts", "feed"], refetchType: "none" });
    },
  });
}

// Who pawed a post (long press on the "patitas" count). Fetched only while the list is open.
export function usePostPawers(postId, { enabled = true } = {}) {
  return useQuery({
    queryKey: ["posts", postId, "pawers"],
    queryFn: async () => {
      const response = await fetch(`/api/posts/${postId}/pawers`);
      if (!response.ok) {
        throw new Error("Failed to fetch pawers");
      }
      const data = await response.json();
      return data.pawers ?? [];
    },
    enabled: !!postId && enabled,
  });
}

export function usePostBarks(postId) {
  return useQuery({
    queryKey: ["posts", postId, "barks"],
    queryFn: async () => {
      const response = await fetch(`/api/posts/${postId}/barks`);
      if (!response.ok) {
        throw new Error("Failed to fetch barks");
      }
      const data = await response.json();
      return data.barks;
    },
    enabled: !!postId,
  });
}

export function useCreateBark(postId) {
  const queryClient = useQueryClient();
  // Barks are posted AS the active pet — the API now requires a petId and
  // rejects a missing/non-owned pet with 400. Read it here so the call site
  // stays mutateAsync(text).
  const { data: currentPet } = useCurrentPet();

  return useMutation({
    mutationFn: async (text) => {
      const petId = currentPet?.id;
      if (!petId) {
        // No active pet — surface a friendly error instead of sending a null
        // pet into a guaranteed 400.
        throw new Error("Pick a pet before barking.");
      }

      const response = await fetch(`/api/posts/${postId}/barks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, petId }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to create bark");
      }

      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["posts", postId, "barks"] });
      // Perf (feed comment speed): bark_count on the feed list is already updated locally via the
      // onBarkAdded callback (see (tabs)/index.jsx), so a full network refetch of the 20-post feed
      // here only added latency without changing anything on screen. Mirrors the useTogglePaw fix
      // (perf audit 2026-10-23) — mark the feed stale instead of forcing a refetch.
      queryClient.invalidateQueries({ queryKey: ["posts", "feed"], refetchType: "none" });
    },
  });
}

// Delete the caller's OWN comment/bark (A3 — Apple-1.2 delete-your-own-content).
// The API (DELETE /api/posts/[id]/barks/[barkId]) is author-scoped, so this can only
// ever remove the caller's bark. On success we refresh the post's bark thread + feed.
export function useDeleteBark(postId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (barkId) => {
      const response = await fetch(`/api/posts/${postId}/barks/${barkId}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to delete comment");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["posts", postId, "barks"] });
      // Perf: see useCreateBark above — the feed's bark_count is updated locally, not from this refetch.
      queryClient.invalidateQueries({ queryKey: ["posts", "feed"], refetchType: "none" });
    },
  });
}
