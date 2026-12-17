// An appointment a clinic brought from its previous system (0216) and its entry in the calendar: what one says, the
// other says too. Used by the import, which writes both, and by the edit of one (clinic/appointments/[appointmentId]).

import { date, text } from "@/app/api/utils/clinicFile";

export const APPOINTMENT_MINUTES = 30;
export const APPOINTMENT_STATUSES = ["scheduled", "done", "cancelled", "no_show"];

/** The notes of the calendar entry. A service the business offers is linked instead of written. */
export const entryNotes = (a, serviceId) =>
  [serviceId ? null : a.service, a.vet_name, a.notes].filter(Boolean).join("\n").slice(0, 2000) || null;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The fields of an edit, only the ones sent: { fields } or { error }. No time, or no status, is a valid answer. */
export function appointmentFields(body) {
  const fields = {};
  const sent = (key) => body && typeof body === "object" && Object.hasOwn(body, key);
  if (sent("date")) {
    fields.date = date(body.date);
    if (!fields.date) return { error: "date_invalid" };
  }
  if (sent("time")) {
    fields.time = text(body.time, 5);
    if (fields.time && !TIME.test(fields.time)) return { error: "time_invalid" };
  }
  if (sent("status")) {
    fields.status = text(body.status, 20);
    if (fields.status && !APPOINTMENT_STATUSES.includes(fields.status)) return { error: "status_invalid" };
  }
  if (sent("service")) fields.service = text(body.service, 200);
  if (sent("vet_name")) fields.vet_name = text(body.vet_name);
  if (sent("notes")) fields.notes = text(body.notes, 2000);
  return { fields };
}
