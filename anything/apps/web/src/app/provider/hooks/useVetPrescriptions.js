import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

// A vet's prescriptions for a pet (0053) and their SENASA (SIGTRAZAVET) hand-off (0209).

export const vetRxKey = (providerId, petId) => ["provider-prescriptions", String(providerId), String(petId)];
const listUrl = (providerId, petId) => `/api/providers/${providerId}/pets/${petId}/prescriptions`;

async function getJson(url, init) {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // i18n-ok: the card maps `code` / `fields` to its own words
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.code;
    err.fields = data?.fields ?? data?.missing;
    throw err;
  }
  return data;
}

const jsonInit = (method, body) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function useVetPrescriptions(providerId, petId) {
  return useQuery({
    queryKey: vetRxKey(providerId, petId),
    queryFn: () => getJson(listUrl(providerId, petId)),
    enabled: !!providerId && !!petId,
    retry: false,
  });
}

function useRxMutation(providerId, petId, fn) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: vetRxKey(providerId, petId) }),
  });
}

export function useIssuePrescription(providerId, petId) {
  return useRxMutation(providerId, petId, (body) => getJson(listUrl(providerId, petId), jsonInit("POST", body)));
}

export function useCancelPrescription(providerId, petId) {
  return useRxMutation(providerId, petId, (rxId) =>
    getJson(`/api/providers/${providerId}/prescriptions/${rxId}`, jsonInit("PATCH", { status: "cancelled" })),
  );
}

export function useSendToRegistry(providerId, petId) {
  return useRxMutation(providerId, petId, (rxId) =>
    getJson(`/api/providers/${providerId}/prescriptions/${rxId}/registry`, jsonInit("POST", { action: "submit" })),
  );
}
