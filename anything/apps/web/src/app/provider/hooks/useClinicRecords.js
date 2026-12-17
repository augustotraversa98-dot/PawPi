import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { call, useClinicMutation } from "./useClinicClients";

// The clinic's own records in the panel: the patients it brought from another system or added itself, one patient's
// whole history, and the appointments that came with them.

const base = (providerId) => `/api/providers/${providerId}/clinic`;
const patientKey = (providerId, patientId) => ["clinic-patient", String(providerId), String(patientId)];

export function useClinicPatients(providerId, q, sort, missing = false) {
  return useInfiniteQuery({
    queryKey: ["clinic-patients", String(providerId), q, sort, missing],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      call(`${base(providerId)}/patients?${new URLSearchParams({ view: "records", q, sort, ...(missing ? { missing: "1" } : {}), offset: String(pageParam) })}`),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, page) => n + page.patients.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
    placeholderData: (previous) => previous, // the list stays put while a new search is on its way
    enabled: providerId != null && providerId !== "",
    retry: false,
  });
}

/** Historias clínicas' own list, in real pages (Pager) rather than "load more": one request per page and size. */
export function useClinicRecordsPage(providerId, q, sort, missing, page, size) {
  return useQuery({
    queryKey: ["clinic-patients-page", String(providerId), q, sort, missing, page, size],
    queryFn: () =>
      call(
        `${base(providerId)}/patients?${new URLSearchParams({
          view: "records",
          q,
          sort,
          ...(missing ? { missing: "1" } : {}),
          offset: String(page * size),
          limit: String(size),
        })}`,
      ),
    placeholderData: (previous) => previous, // the list stays put while the next page loads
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

const patientUrl = (providerId, patientId) => `${base(providerId)}/patients/${patientId}`;

/** Correct one entry of the history, or move it to another pet (patient_id / new_patient). */
export const useSaveEntry = (providerId, patientId) =>
  useClinicMutation(providerId, (change) => call(`${patientUrl(providerId, patientId)}/history`, "PATCH", change));

export const useRemoveEntry = (providerId, patientId) =>
  useClinicMutation(providerId, (which) => call(`${patientUrl(providerId, patientId)}/history`, "DELETE", which));

/** What the file said of an imported entry, cell by cell. */
export const useOriginalEntry = (providerId, patientId, { entry, id }) =>
  useQuery({
    queryKey: [...patientKey(providerId, patientId), "original", entry, id],
    queryFn: async () =>
      (await call(`${patientUrl(providerId, patientId)}/history?${new URLSearchParams({ entry, id: String(id) })}`)).original,
    retry: false,
  });

export const useSavePatient = (providerId, patientId) =>
  useClinicMutation(providerId, (fields) => call(patientUrl(providerId, patientId), "PATCH", fields));

export const useRemovePatient = (providerId, patientId) =>
  useClinicMutation(providerId, () => call(patientUrl(providerId, patientId), "DELETE"));

/** Ask the family to link this patient to the pet they already have in PawPi (0222), or take the question back. */
export const useAskToLink = (providerId, patientId) =>
  useClinicMutation(providerId, () => call(`${patientUrl(providerId, patientId)}/link-request`, "POST"));

export const useCancelLinkRequest = (providerId, patientId) =>
  useClinicMutation(providerId, () => call(`${patientUrl(providerId, patientId)}/link-request`, "DELETE"));

/** The two are one animal: answers the one that stays. */
export const useMergePatients = (providerId, patientId) =>
  useClinicMutation(providerId, (otherId) => call(`${patientUrl(providerId, patientId)}/merge`, "POST", { patient_id: otherId }));

// An imported appointment in the words of a PawPi booking, so Reservas lists both together.
const BOOKING_STATUS = { scheduled: "confirmed", done: "completed", cancelled: "cancelled", no_show: "no_show" };

export const asBooking = (a) => ({
  id: `imp-${a.id}`,
  appointment_id: a.id,
  imported: true,
  booking_code: a.booking_code,
  external_number: a.external_number,
  clinic_patient_id: a.patient_id,
  clinic_client_id: a.client_id,
  pet_name: a.pet_name,
  owner_name: a.owner_name,
  owner_phone: a.owner_phone,
  owner_email: a.owner_email,
  owner_doc: a.owner_doc,
  service_name: a.service,
  booking_status: BOOKING_STATUS[a.status] ?? null,
  appointment_date: a.appointment_date,
  appointment_time: a.appointment_time,
  start_at: a.starts_at,
  end_at: a.ends_at,
  in_calendar: a.in_calendar,
  vet_name: a.vet_name,
  notes: a.notes,
  created_at: a.created_at,
});

export const useImportedBookings = (providerId) =>
  useQuery({
    queryKey: ["clinic-appointments", String(providerId)],
    queryFn: async () => (await call(`${base(providerId)}/appointments`)).appointments.map(asBooking),
    enabled: providerId != null && providerId !== "",
    retry: false,
  });

/** The ones of these days ("YYYY-MM-DD", `to` excluded) that are not an entry of the calendar: past, or without a time. */
export const useAppointmentsOffCalendar = (providerId, from, to) =>
  useQuery({
    queryKey: ["clinic-appointments", String(providerId), from, to],
    queryFn: async () =>
      (await call(`${base(providerId)}/appointments?${new URLSearchParams({ from, to })}`)).appointments.map(asBooking),
    enabled: providerId != null && providerId !== "",
    retry: false,
  });

/** Correct an imported appointment: only the fields given change, and the calendar follows. */
export const useSaveAppointment = (providerId) =>
  useClinicMutation(providerId, ({ id, ...fields }) => call(`${base(providerId)}/appointments/${id}`, "PATCH", fields));
