// useHousehold — the data layer for the multi-pet household home (unit E14).
//
// Reads GET /api/household (all the user's dogs — owned + co-cared — each with today's ring status +
// streak, plus the optional family streak) and exposes the family-streak opt-in toggle. Degrades
// cleanly: a pre-migration backend still lists dogs (family streak absent/inert).

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export function householdKey() {
  return ["household"];
}

export function useHousehold() {
  return useQuery({
    queryKey: householdKey(),
    staleTime: 30 * 1000,
    queryFn: async () => {
      const res = await fetch(`/api/household`);
      if (!res.ok) throw new Error("Failed to load household");
      return res.json();
    },
  });
}

export function useFamilyStreakOptIn() {
  const queryClient = useQueryClient();
  const action = useMutation({
    mutationFn: async (body) => {
      const res = await fetch(`/api/household`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data.error || "Action failed");
        err.status = res.status;
        throw err;
      }
      return data;
    },
    // Optimistic: the family-streak switch moves on tap; a refused save puts back the previous value.
    onMutate: async (body) => {
      await queryClient.cancelQueries({ queryKey: householdKey() });
      const previous = queryClient.getQueryData(householdKey());
      const optedIn = body?.action === "family_streak_opt_in";
      queryClient.setQueryData(householdKey(), (old) =>
        old ? { ...old, family_streak: { ...(old.family_streak || {}), opted_in: optedIn } } : old,
      );
      return { previous };
    },
    onError: (_err, _body, context) => {
      if (context?.previous !== undefined) queryClient.setQueryData(householdKey(), context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: householdKey() }),
  });
  return {
    ...action,
    optIn: () => action.mutateAsync({ action: "family_streak_opt_in" }),
    optOut: () => action.mutateAsync({ action: "family_streak_opt_out" }),
  };
}
