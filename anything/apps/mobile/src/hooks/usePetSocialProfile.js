import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { friendStreaksKey } from "@/hooks/useFriendStreaks";
import { followFailure } from "@/utils/followError";

// (AUDIT A-31) The profile payload's `isFollowing` depends on the VIEWER pet, so
// the cache must be keyed on both. Keying on petId alone served a stale
// isFollowing after switching the active pet.
export function petProfileKey(petId, viewerPetId) {
  return ["petProfile", petId, viewerPetId ?? null];
}

// Dog Social Profile data. GET /api/pets/[id]/profile returns the pet identity,
// owner, aggregate stats, isFollowing (only when viewerPetId is supplied) and
// the pet's posts for the daily-moments grid. Keyed on petId + viewerPetId so
// useToggleFollow can optimistically patch the same cache entry.
export function usePetSocialProfile(petId, viewerPetId) {
  return useQuery({
    queryKey: petProfileKey(petId, viewerPetId),
    queryFn: async () => {
      const qs = viewerPetId ? `?viewerPetId=${viewerPetId}` : "";
      const response = await fetch(`/api/pets/${petId}/profile${qs}`);
      if (!response.ok) {
        throw new Error("Failed to fetch pet profile");
      }
      return response.json();
    },
    enabled: !!petId,
    // Perf audit 2026-10-23: was 0, which refetched on EVERY mount, pet-profile open and return from background
    // (5-6 requests after a 3 s app switch). Mutations invalidate this key explicitly, and a stale entry still
    // refetches on mount/focus once the window passes, so freshness is bounded, not lost.
    staleTime: 30 * 1000, // follow mutations and useCreatePost invalidate ["petProfile", ...]
    refetchOnMount: true,
    refetchOnWindowFocus: true,
  });
}

// One post of this dog, opened from a notification (a paw, a bark, the welcome paw) when the profile's grid page does not
// reach it (an older post). Same read and the same gates as the profile (private account, daily-moments lock): the
// server answers `focusPost` = the post, or null when it is gone. Only enabled by the caller when it is needed.
export function usePetProfileFocusPost(petId, viewerPetId, postId, { enabled = true } = {}) {
  return useQuery({
    queryKey: ["petProfileFocusPost", petId, viewerPetId ?? null, postId],
    queryFn: async () => {
      const qs = new URLSearchParams({ postId: String(postId), limit: "1" });
      if (viewerPetId) qs.set("viewerPetId", String(viewerPetId));
      const response = await fetch(`/api/pets/${petId}/profile?${qs.toString()}`);
      if (!response.ok) throw new Error("Failed to fetch post");
      const body = await response.json();
      return body?.focusPost ?? null;
    },
    enabled: enabled && !!petId && !!postId,
    staleTime: 30 * 1000,
    retry: 1,
  });
}

// Followers / Following list for a pet (ticket 2.61). rel = "followers" |
// "following". Returns public pet cards each with an `is_following` flag for the
// viewer's active pet, so the row toggle renders correct in one round-trip.
export function useFollowList(petId, rel, viewerPetId) {
  return useQuery({
    queryKey: ["follows", petId, rel, viewerPetId],
    queryFn: async () => {
      if (!petId) return [];
      const qs = new URLSearchParams({ rel });
      if (viewerPetId) qs.set("viewerPetId", String(viewerPetId));
      const response = await fetch(`/api/pets/${petId}/follows?${qs.toString()}`);
      if (!response.ok) {
        throw new Error("Failed to load follows");
      }
      const data = await response.json();
      return data.pets ?? [];
    },
    enabled: !!petId,
    staleTime: 1000 * 30,
  });
}

// Follow / unfollow the profile pet. Mirrors useTogglePaw's optimistic pattern:
// flip isFollowing and bump stats.followers on the ["petProfile", petId] cache
// immediately, roll back on error, and invalidate on settle so the server count
// wins. Pass the viewer's active pet as followerPetId.
//
// Private accounts (0192): on a private dog the viewer does not follow, POST sends a follow request instead (the server
// answers { requested: true }), and DELETE withdraws it. Pass `requested` (the profile's followRequested) so a tap on
// "Requested" cancels; the optimistic patch flips followRequested and leaves the hidden counts alone.
export function useToggleFollow(petId) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ isFollowing, requested, viewerPetId }) => {
      const method = isFollowing || requested ? "DELETE" : "POST";
      const response = await fetch(`/api/pets/${petId}/follow`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ followerPetId: viewerPetId }),
      });

      if (!response.ok) {
        throw await followFailure(response);
      }

      return response.json();
    },
    onMutate: async ({ isFollowing, requested, viewerPetId }) => {
      // (AUDIT A-31) Patch the exact viewer-scoped cache entry; invalidate on the
      // ["petProfile", petId] prefix so every viewer's entry re-syncs from server.
      const key = petProfileKey(petId, viewerPetId);
      await queryClient.cancelQueries({ queryKey: key });

      const previous = queryClient.getQueryData(key);

      queryClient.setQueryData(key, (old) => {
        if (!old) return old;
        // A private dog the viewer cannot see: only the request state changes.
        if (old.privateLocked) return { ...old, followRequested: !requested };
        const delta = isFollowing ? -1 : 1;
        return {
          ...old,
          isFollowing: !isFollowing,
          stats: {
            ...old.stats,
            followers: Math.max(0, (old.stats?.followers ?? 0) + delta),
          },
        };
      });

      return { previous, key };
    },
    onError: (err, variables, context) => {
      if (context?.previous !== undefined && context?.key) {
        queryClient.setQueryData(context.key, context.previous);
      }
    },
    onSettled: () => {
      // Whole prefix: the followed dog's entries AND the viewer's own profile (its "following" count). Ids from route
      // params are strings while the active pet's id is a number, so an exact [petId] key can miss an entry.
      queryClient.invalidateQueries({ queryKey: ["petProfile"] });
      // Following decides whose streak the viewer sees.
      queryClient.invalidateQueries({ queryKey: friendStreaksKey });
      // Same refreshes as a follow from the Followers / Following list (app/follows.jsx): the feed is
      // following-first, and those lists carry the viewer's is_following flag.
      queryClient.invalidateQueries({ queryKey: ["posts", "feed"] });
      queryClient.invalidateQueries({ queryKey: ["follows"] });
    },
  });
}
