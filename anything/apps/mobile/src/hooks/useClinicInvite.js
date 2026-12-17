import { useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

// A clinic's invitation to its client (migration 0215): what it is, the 6-digit check, accepting it, and bringing what
// the clinic wrote since. The code is only ever sent in a request body; never store or log it.

export async function clinicInviteRequest(step, body) {
  const res = await fetch(`/api/clinic-invites/${step}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  const error = new Error("clinic invite request failed");
  error.code = res.status === 429 ? "too_many" : String(data?.code ?? "").replace(/^clinic_invite_/, "");
  throw error;
}

const ERRORS = ["invalid", "expired", "revoked", "used", "already_yours", "confirm_wrong", "confirm_expired", "phone_wrong", "too_many",
  "species_differs", "bad_choice", "nothing_chosen", "not_sent"];
export const clinicInviteErrorKey = (error) =>
  `clinicInvite.errors.${ERRORS.includes(error?.code) ? error.code : "generic"}`;

/** The invitation behind a typed code, or null when the code is not a clinic's (then it may be a family code). */
export async function findClinicInvite(code) {
  try {
    return (await clinicInviteRequest("preview", { code })).invite ?? null;
  } catch (error) {
    if (error.code === "invalid" || error.code === "clinic_invites_unavailable" || error.code === "") return null;
    throw error;
  }
}

export function useAcceptClinicInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) => clinicInviteRequest("accept", body),
    gcTime: 0,
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

/** On opening the vet record: bring what the linked clinics added. Silent, and never in the way of the screen. */
export function useClinicRecordSync(petId) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!petId) return;
    clinicInviteRequest("sync", { petId })
      .then(({ clinics }) => {
        if (clinics?.some((c) => c.added + c.merged > 0)) queryClient.invalidateQueries();
      })
      .catch(() => {});
  }, [petId, queryClient]);
}
