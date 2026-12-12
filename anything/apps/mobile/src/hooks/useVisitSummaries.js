import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

// Vet Voice: recorded visits and their summaries (server: /api/providers/[id]/visit-summaries, migration 0202).
//   GET    …/visit-summaries                       — { live, summarize, today, summaries }
//   POST   …/visit-summaries                       — save a recorded visit as a draft (Claude writes the summary)
//   GET    …/visit-summaries/[id]                  — one, with the transcript
//   PATCH  …/visit-summaries/[id]                  — the vet's corrections / a walk-in's details
//   DELETE …/visit-summaries/[id]
//   POST   …/visit-summaries/[id]/summarize        — write the summary again from the recording
//   POST   …/visit-summaries/[id]/share            — put it on the pet's PawPi record (DELETE takes it off)
//   POST   …/visit-summaries/[id]/email            — email it to the owner
//   POST   …/visit-summaries/stream                — a live recording session (AssemblyAI)
// Owner side: GET /api/vet-record/visit-summaries?petId= — the summaries a vet put on the pet's record.

export const VISITS_UNAVAILABLE = "visit_summaries_unavailable";
export const visitsKey = (providerId) => ["visit-summaries", String(providerId ?? "")];
export const visitKey = (providerId, id) => ["visit-summary", String(providerId ?? ""), String(id ?? "")];
export const petVisitsKey = (petId) => ["pet-visit-summaries", String(petId ?? "")];

const base = (providerId) => `/api/providers/${providerId}/visit-summaries`;

async function failure(response) {
  const body = await response.json().catch(() => ({}));
  const error = new Error(body.error || "Visit request failed");
  error.status = response.status;
  error.code = body.code;
  return error;
}

async function send(url, method, body) {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw await failure(response);
  if (response.status === 204) return null;
  return response.json();
}

/** Today's patients, the drafts and recent summaries, and what is switched on. */
export function useVisitOverview(providerId, { enabled = true } = {}) {
  return useQuery({
    queryKey: visitsKey(providerId),
    enabled: enabled && !!providerId,
    staleTime: 30 * 1000,
    queryFn: async () => {
      const response = await fetch(base(providerId));
      if (!response.ok) {
        const error = await failure(response);
        if (error.code === VISITS_UNAVAILABLE) return { available: false, live: false, summarize: false, today: [], summaries: [] };
        throw error;
      }
      const data = await response.json();
      return {
        available: true,
        live: data.live === true,
        summarize: data.summarize === true,
        today: Array.isArray(data.today) ? data.today : [],
        summaries: Array.isArray(data.summaries) ? data.summaries : [],
      };
    },
  });
}

export function useVisitSummary(providerId, id) {
  return useQuery({
    queryKey: visitKey(providerId, id),
    enabled: !!providerId && !!id,
    queryFn: async () => (await send(`${base(providerId)}/${id}`, "GET")).summary,
  });
}

function useVisitMutation(providerId, run) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (data) => {
      if (data?.summary?.id) queryClient.setQueryData(visitKey(providerId, data.summary.id), data.summary);
      queryClient.invalidateQueries({ queryKey: visitsKey(providerId) });
    },
  });
}

/** Save a recorded visit: { transcript, language, appointment_id | calendar_entry_id | client_name, … }. */
export const useCreateVisit = (providerId) => useVisitMutation(providerId, (body) => send(base(providerId), "POST", body));

export const useUpdateVisit = (providerId, id) =>
  useVisitMutation(providerId, (body) => send(`${base(providerId)}/${id}`, "PATCH", body));

export const useResummarizeVisit = (providerId, id) =>
  useVisitMutation(providerId, () => send(`${base(providerId)}/${id}/summarize`, "POST", {}));

export const useShareVisit = (providerId, id) =>
  useVisitMutation(providerId, (shared = true) => send(`${base(providerId)}/${id}/share`, shared ? "POST" : "DELETE", shared ? {} : undefined));

export const useEmailVisit = (providerId, id) =>
  useVisitMutation(providerId, () => send(`${base(providerId)}/${id}/email`, "POST", {}));

export function useDeleteVisit(providerId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id) => send(`${base(providerId)}/${id}`, "DELETE"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: visitsKey(providerId) }),
  });
}

/** A live recording session: { ok: true, url } or { ok: false, reason }. Never throws. */
export async function requestVisitSession(providerId, { language, keyterms = [] }) {
  try {
    const response = await fetch(`${base(providerId)}/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language, keyterms: keyterms.join(",") }),
    });
    if (response.status === 429) return { ok: false, reason: "busy" };
    if (!response.ok) return { ok: false, reason: response.status === 503 ? "unavailable" : "failed" };
    const data = await response.json();
    if (typeof data?.url !== "string" || !data.url.startsWith("wss://")) return { ok: false, reason: "failed" };
    return { ok: true, url: data.url, maxSeconds: Number(data.maxSeconds) || 3600 };
  } catch {
    return { ok: false, reason: "offline" };
  }
}

/** Owner side: the summaries a vet put on this pet's record. */
export function usePetVisitSummaries(petId) {
  return useQuery({
    queryKey: petVisitsKey(petId),
    enabled: !!petId,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const response = await fetch(`/api/vet-record/visit-summaries?petId=${encodeURIComponent(petId)}`);
      if (!response.ok) throw await failure(response);
      const data = await response.json();
      return Array.isArray(data.summaries) ? data.summaries : [];
    },
  });
}
