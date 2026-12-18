import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

// Treatment reminders a business sends for a pet (0177, docs/vet-care-plans.md).

export const carePlansKey = (providerId, petId) => ["provider-care-plans", String(providerId), String(petId)];
export const carePlansUrl = (providerId, petId) => `/api/providers/${providerId}/pets/${petId}/care-plans`;

async function getJson(url, init) {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // i18n-ok: serverErrorMessage shows the screen's own text in Spanish
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }
  return data;
}

export function useCarePlans(providerId, petId) {
  return useQuery({
    queryKey: carePlansKey(providerId, petId),
    queryFn: () => getJson(carePlansUrl(providerId, petId)),
    enabled: !!providerId && !!petId,
    retry: false,
  });
}

export function useSendCarePlan(providerId, petId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) =>
      getJson(carePlansUrl(providerId, petId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: carePlansKey(providerId, petId) }),
  });
}

export function useWithdrawCarePlan(providerId, petId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (planId) =>
      getJson(`/api/providers/${providerId}/care-plans/${planId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "withdraw" }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: carePlansKey(providerId, petId) }),
  });
}

/** The business changes a treatment it sent (0188): `{ planId, ...fields }`. */
export function useUpdateCarePlan(providerId, petId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ planId, ...body }) =>
      getJson(`/api/providers/${providerId}/care-plans/${planId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", ...body }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: carePlansKey(providerId, petId) }),
  });
}

// The same box on a patient the clinic imported, whose owner is not in PawPi yet (0225): reminders wait on the record
// and reach the owner when they accept this pet's history.
export const clinicCarePlansKey = (providerId, patientId) => ["clinic-care-plans", String(providerId), String(patientId)];
const clinicCarePlansUrl = (providerId, patientId) => `/api/providers/${providerId}/clinic/patients/${patientId}/care-plans`;

export function useClinicCarePlans(providerId, patientId) {
  return useQuery({
    queryKey: clinicCarePlansKey(providerId, patientId),
    queryFn: () => getJson(clinicCarePlansUrl(providerId, patientId)),
    enabled: !!providerId && !!patientId,
    retry: false,
  });
}

function useClinicPlanMutation(providerId, patientId, request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: clinicCarePlansKey(providerId, patientId) }),
  });
}

const sendJson = (url, method, body) =>
  getJson(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const useSaveClinicCarePlan = (providerId, patientId) =>
  useClinicPlanMutation(providerId, patientId, (body) => sendJson(clinicCarePlansUrl(providerId, patientId), "POST", body));

export const useWithdrawClinicCarePlan = (providerId, patientId) =>
  useClinicPlanMutation(providerId, patientId, (planId) =>
    sendJson(`${clinicCarePlansUrl(providerId, patientId)}/${planId}`, "PATCH", { action: "withdraw" }),
  );

export const useUpdateClinicCarePlan = (providerId, patientId) =>
  useClinicPlanMutation(providerId, patientId, ({ planId, ...body }) =>
    sendJson(`${clinicCarePlansUrl(providerId, patientId)}/${planId}`, "PATCH", { action: "update", ...body }),
  );
