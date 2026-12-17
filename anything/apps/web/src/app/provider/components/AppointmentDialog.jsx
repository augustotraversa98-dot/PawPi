import { toast } from "sonner";
import { useSaveAppointment } from "../hooks/useClinicRecords";
import appointmentCopy from "../i18n/appointment";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { bookingStatusName } from "../i18n/lib/labels";
import { serverErrorMessage } from "../i18n/lib/serverError";
import { FIELD, PRIMARY, QUIET } from "../lib/panelStyles";
import { ClinicDialog } from "./ClinicDialog";

// Correct an appointment that came from another system: what the file did not say (its state, its time) or said wrong.
// `booking` is useClinicRecords' asBooking.
const STATUSES = { scheduled: "confirmed", done: "completed", cancelled: "cancelled", no_show: "no_show" };
const LABEL = "mt-3 block font-semibold";

export default function AppointmentDialog({ providerId, booking, onClose }) {
  const { t, lang } = useProviderCopy(appointmentCopy);
  const save = useSaveAppointment(providerId);
  const now = {
    date: String(booking.appointment_date ?? "").slice(0, 10),
    time: booking.appointment_time ?? "",
    status: Object.keys(STATUSES).find((key) => STATUSES[key] === booking.booking_status) ?? "",
    service: booking.service_name ?? "",
    vet_name: booking.vet_name ?? "",
    notes: booking.notes ?? "",
  };
  const onSave = (event) => {
    event.preventDefault();
    const changed = [...new FormData(event.currentTarget)].filter(([field, value]) => value.trim() !== now[field]);
    if (changed.length === 0) return onClose();
    save.mutate(
      { id: booking.appointment_id, ...Object.fromEntries(changed) },
      {
        onSuccess: () => {
          toast.success(t.saved);
          onClose();
        },
        onError: (error) => toast.error(serverErrorMessage(error, lang, t.failed, appointmentCopy)),
      },
    );
  };
  const field = (name, props) => (
    <label className={LABEL}>
      {t.fields[name]}
      <input name={name} defaultValue={now[name]} className={FIELD} {...props} />
    </label>
  );
  return (
    <ClinicDialog title={booking.pet_name || booking.owner_name || t.title} onSubmit={onSave} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        {field("date", { type: "date", required: true })}
        {field("time", { type: "time" })}
      </div>
      <p className="mt-1 text-[#7A6254]">{t.timeHelp}</p>
      <label className={LABEL}>
        {t.fields.status}
        <select name="status" defaultValue={now.status} className={FIELD}>
          <option value="">{t.unknown}</option>
          {Object.entries(STATUSES).map(([key, name]) => (
            <option key={key} value={key}>
              {bookingStatusName(name, lang)}
            </option>
          ))}
        </select>
      </label>
      {field("service", { maxLength: 200 })}
      {field("vet_name", { maxLength: 120 })}
      <label className={LABEL}>
        {t.fields.notes}
        <textarea name="notes" rows={3} maxLength={2000} defaultValue={now.notes} className={FIELD} />
      </label>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className={QUIET} onClick={onClose}>
          {t.close}
        </button>
        <button type="submit" className={PRIMARY} disabled={save.isPending}>
          {t.save}
        </button>
      </div>
    </ClinicDialog>
  );
}
