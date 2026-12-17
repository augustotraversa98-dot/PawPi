import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { call } from "./useClinicClients";

// The clinic's own records in the panel: the patients it brought from another system or added itself, one patient's
// whole history, and the appointments that came with them.

const base = (providerId) => `/api/providers/${providerId}/clinic`;
const patientKey = (providerId, patientId) => ["clinic-patient", String(providerId), String(patientId)];

export function useClinicPatients(providerId, q, sort, onlyGaps = false) {
  return useInfiniteQuery({
    queryKey: ["clinic-patients", String(providerId), q, sort, onlyGaps ? "gaps" : "all"],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      call(
        `${base(providerId)}/patients?${new URLSearchParams({
          view: "records",
          q,
          sort,
          offset: String(pageParam),
          ...(onlyGaps ? { gaps: "1" } : {}),
        })}`,
      ),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, page) => n + page.patients.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
    placeholderData: (previous) => previous, // the list stays put while a new search is on its way
    enabled: providerId != null && providerId !== "",
    retry: false,
  });
}

export const useClinicPatient = (providerId, patientId) =>
  useQuery({
    queryKey: patientKey(providerId, patientId),
    queryFn: () => call(`${base(providerId)}/patients/${patientId}`),
    retry: false,
  });

/** Adds one visit or one vaccine / treatment to the patient's history. */
export function useAddHistory(providerId, patientId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entry) => call(`${base(providerId)}/patients/${patientId}/history`, "POST", entry),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: patientKey(providerId, patientId) }),
        queryClient.invalidateQueries({ queryKey: ["clinic-patients", String(providerId)] }),
      ]),
  });
}

/** A correction to a row of the history, imported or typed: only the fields it names change. */
export function useEditHistory(providerId, patientId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entry) => call(`${base(providerId)}/patients/${patientId}/history`, "PATCH", entry),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: patientKey(providerId, patientId) }),
        queryClient.invalidateQueries({ queryKey: ["clinic-patients", String(providerId)] }),
      ]),
  });
}

// An imported appointment in the words of a PawPi booking, so Reservas lists both together.
const BOOKING_STATUS = { scheduled: "confirmed", done: "completed", cancelled: "cancelled", no_show: "no_show" };

export const asBooking = (a) => ({
  id: `imp-${a.id}`,
  imported: true,
  clinic_patient_id: a.patient_id,
  pet_name: a.pet_name,
  owner_name: a.owner_name,
  service_name: a.service,
  booking_status: BOOKING_STATUS[a.status] ?? null,
  appointment_date: a.appointment_date,
  appointment_time: a.appointment_time,
  start_at: a.starts_at,
  in_calendar: a.in_calendar,
  vet_name: a.vet_name,
  created_at: a.created_at,
});

export const useImportedBookings = (providerId) =>
  useQuery({
    queryKey: ["clinic-appointments", String(providerId)],
    queryFn: async () => (await call(`${base(providerId)}/appointments`)).appointments.map(asBooking),
    enabled: providerId != null && providerId !== "",
    retry: false,
  });
