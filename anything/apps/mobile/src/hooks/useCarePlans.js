import { useQuery } from "@tanstack/react-query";

// Treatment reminders vets sent (0177, docs/vet-care-plans.md): across the person's dogs (as owner or family), the
// ones waiting for an answer and the accepted ones still running.
export const CARE_PLANS_KEY = ["care-plans"];

export function useCarePlans() {
  return useQuery({
    queryKey: CARE_PLANS_KEY,
    queryFn: async () => {
      const res = await fetch("/api/care-plans");
      if (!res.ok) throw new Error("Failed to load treatment reminders");
      return res.json();
    },
    staleTime: 60 * 1000,
  });
}

/** POST an answer. Resolves { ok, code, data }: `code` is the server's reason when it refused. */
export async function answerCarePlan(planId, body) {
  const res = await fetch(`/api/care-plans/${planId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, code: res.ok ? null : data?.code ?? "failed", data };
}
