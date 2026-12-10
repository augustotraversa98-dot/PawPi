import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

// Follow requests to the viewer's dogs (private accounts, migration 0192), shown at the top of the bell with Accept /
// Decline. Empty (never an error state) before the server supports them.
export const followRequestsKey = ["followRequests"];

export function useFollowRequests() {
  return useQuery({
    queryKey: followRequestsKey,
    queryFn: async () => {
      const res = await fetch("/api/follow-requests");
      if (!res.ok) throw new Error("Failed to load follow requests");
      const data = await res.json();
      return data.requests ?? [];
    },
    staleTime: 1000 * 30,
  });
}

// Accept or decline one request: { id, action: "accept" | "decline" }. The row leaves the list at once; on failure it
// comes back (the caller shows an alert).
export function useAnswerFollowRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }) => {
      const res = await fetch(`/api/follow-requests/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error("Failed to answer the follow request");
      return res.json();
    },
    onMutate: async ({ id }) => {
      await queryClient.cancelQueries({ queryKey: followRequestsKey });
      const previous = queryClient.getQueryData(followRequestsKey);
      queryClient.setQueryData(followRequestsKey, (old) => (old || []).filter((r) => r.id !== id));
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous !== undefined) queryClient.setQueryData(followRequestsKey, context.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: followRequestsKey });
      // An accepted request is a new follower on the dog's profile.
      queryClient.invalidateQueries({ queryKey: ["petProfile"] });
      queryClient.invalidateQueries({ queryKey: ["follows"] });
    },
  });
}
