import { useMemo, useState } from "react";
import { X, Loader2, Pencil, Trash2, CalendarClock, Ban } from "lucide-react";
import { toast } from "sonner";
import {
  useSaveCalendarEntry,
  useDeleteCalendarEntry,
  useRescheduleBooking,
  useCalendarClients,
  useProviderServices,
} from "../hooks/useProviders";
import { COLORS } from "../lib/colors";
import {
  zonedToIso,
  zonedMinutes,
  hhmm,
  parseHhmm,
  DEFAULT_ENTRY_MIN,
} from "../lib/calendar";
import { isOutsideHours, dateFromYmd } from "../lib/businessHours";
import calendarCopy from "../i18n/calendar";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDate } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";

// The editing half of the business calendar (/provider/calendar): add / edit a hand-added appointment or
// block (EntryForm), look at one (EntryDetail), and confirm a drag (MoveConfirm). Times are always the
// PROVIDER's wall clock (providers.time_zone), the same clock the grid and PawPi's booking flow use.

const SPECIES = ["dog", "cat", "other"];
// i18n-ok: stored values of provider_calendar_entries.kind, never shown
const ENTRY_KINDS = ["appointment", "block"];

// Error text for a failed save / move: a known code first, else the server message (translated in es).
export function calendarErrorText(err, t, lang, fallback) {
  if (err?.code && Object.hasOwn(t.errors, err.code)) return t.errors[err.code];
  return serverErrorMessage(err, lang, fallback, calendarCopy);
}

// "Tue 16 Jun, 14:00–14:30" for a provider-local date + minutes.
export function slotLabel(dateStr, startMin, endMin, lang) {
  const day = formatDate(dateStr, lang, { weekday: "short", day: "numeric", month: "short" });
  return `${day}, ${hhmm(startMin)}–${hhmm(endMin)}`;
}

function Modal({ label, onClose, children, closeLabel }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-5 shadow-xl sm:p-6">
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-[#7A6254] hover:bg-[#FFF7EF]"
        >
          <X className="h-5 w-5" />
        </button>
        {children}
      </div>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold text-[#7A6254]">{label}</span>
      {children}
    </label>
  );
}

const inputClass =
  "w-full rounded-xl border-2 border-[#FFD9B3] bg-white px-3 py-2 text-sm text-[#3B241B] outline-none focus:border-[#FF6F61]";

/**
 * Add or edit a hand-added entry. `initial` = { kind, date:'YYYY-MM-DD', startMin, endMin } for a new one
 * (from a tap on the grid), or `entry` (a stored row) to edit it.
 */
export function EntryForm({ providerId, timeZone, initial, entry, openRanges, onClose }) {
  const { t, lang } = useProviderCopy(calendarCopy);
  const q = t.quickAdd;
  const editing = Boolean(entry);
  const save = useSaveCalendarEntry(providerId);
  const { data: services } = useProviderServices(providerId);
  const activeServices = (services ?? []).filter((s) => s.active !== false);

  const start0 = editing ? zonedMinutes(entry.starts_at, timeZone) : null;
  const end0 = editing ? zonedMinutes(entry.ends_at, timeZone) : null;
  const durationMin = editing
    ? Math.round((new Date(entry.ends_at) - new Date(entry.starts_at)) / 60000)
    : (initial.endMin ?? initial.startMin + DEFAULT_ENTRY_MIN) - initial.startMin;
  const startMin = editing ? start0.minutes : initial.startMin;
  const [form, setForm] = useState(() => ({
    kind: editing ? entry.kind : initial.kind ?? "appointment",
    date: editing ? start0.date : initial.date,
    start: hhmm(startMin),
    end: hhmm(startMin + durationMin),
    allDay: editing ? start0.minutes === 0 && end0.minutes === 0 && durationMin >= 1440 : false,
    title: entry?.title ?? "",
    client_name: entry?.client_name ?? "",
    client_email: entry?.client_email ?? "",
    client_phone: entry?.client_phone ?? "",
    pet_name: entry?.pet_name ?? "",
    pet_species: entry?.pet_species ?? "",
    service_id: entry?.service_id ? String(entry.service_id) : "",
    notes: entry?.notes ?? "",
    notify: true,
  }));
  const [error, setError] = useState(null);
  const [clientFocus, setClientFocus] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const { data: clients } = useCalendarClients(providerId, clientFocus ? form.client_name : "");
  const isAppointment = form.kind === "appointment";

  const onService = (value) => {
    const svc = activeServices.find((s) => String(s.id) === value);
    const s = parseHhmm(form.start);
    if (svc?.duration_min && s != null) {
      set({ service_id: value, end: hhmm(Math.min(s + Number(svc.duration_min), 1440)) });
    } else {
      set({ service_id: value });
    }
  };

  const submit = (e) => {
    e.preventDefault();
    setError(null);
    const s = parseHhmm(form.start);
    let endM = parseHhmm(form.end);
    if (!form.date || (!form.allDay && (s == null || endM == null))) {
      setError(t.errors.time_invalid);
      return;
    }
    if (isAppointment && !form.client_name.trim() && !form.pet_name.trim()) {
      setError(t.errors.client_required);
      return;
    }
    // An end of 00:00 after a later start means midnight at the end of the day.
    if (!form.allDay && endM === 0 && s > 0) endM = 1440;
    if (!form.allDay && endM <= s) {
      setError(t.errors.end_before_start);
      return;
    }
    const startsAt = zonedToIso(form.date, form.allDay ? 0 : s, timeZone);
    const endsAt = zonedToIso(form.date, form.allDay ? 1440 : endM, timeZone);
    const body = isAppointment
      ? {
          client_name: form.client_name,
          client_email: form.client_email,
          client_phone: form.client_phone,
          pet_name: form.pet_name,
          pet_species: form.pet_species || null,
          service_id: form.service_id || null,
          notes: form.notes,
          notify_client: Boolean(form.notify && form.client_email.trim()),
        }
      : { title: form.title, notes: form.notes };
    save.mutate(
      {
        ...(editing ? { id: entry.id } : { kind: form.kind }),
        starts_at: startsAt,
        ends_at: endsAt,
        lang,
        ...body,
      },
      {
        onSuccess: (res) => {
          toast.success(editing ? q.saved : q.added);
          if (res?.linked) {
            toast.success(
              fill(q.linked, { name: form.client_name.trim() || form.pet_name.trim() || q.clientFallback }),
            );
          }
          if (body.notify_client && res?.emailed) {
            if (res.emailed.sent) toast.success(q.emailed);
            else toast.error(q.emailNotSent);
          }
          onClose();
        },
        onError: (err) => setError(calendarErrorText(err, t, lang, q.failed)),
      },
    );
  };

  const suggestions = clientFocus && form.client_name.trim().length >= 2 ? clients ?? [] : [];

  return (
    <Modal label={q.aria} onClose={onClose} closeLabel={q.close}>
      <h2 className="mb-4 pr-8 text-lg font-bold text-[#3B241B]">
        {editing ? q.titleEdit : q.titleNew}
      </h2>
      <form onSubmit={submit} className="space-y-3">
        {!editing && (
          <div className="flex overflow-hidden rounded-xl border-2 border-[#FFD9B3]" role="tablist">
            {ENTRY_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={form.kind === k}
                onClick={() => set({ kind: k })}
                className="flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-sm font-semibold"
                style={
                  form.kind === k
                    ? { backgroundColor: COLORS.coral, color: "#fff" }
                    : { backgroundColor: "#fff", color: "#7A6254" }
                }
              >
                {k === "appointment" ? <CalendarClock className="h-4 w-4" /> : <Ban className="h-4 w-4" />}
                {q.kinds[k]}
              </button>
            ))}
          </div>
        )}

        {/* On a phone three columns cut the date off ("12/07/2"), so the date takes its own row there. */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <div className="col-span-2 sm:col-span-1">
            <Field label={q.date}>
              <input
                type="date"
                required
                value={form.date}
                onChange={(e) => set({ date: e.target.value })}
                className={inputClass}
              />
            </Field>
          </div>
          <Field label={q.start}>
            <input
              type="time"
              step={900}
              disabled={form.allDay}
              value={form.start}
              onChange={(e) => set({ start: e.target.value })}
              className={`${inputClass} disabled:opacity-50`}
            />
          </Field>
          <Field label={q.end}>
            <input
              type="time"
              step={900}
              disabled={form.allDay}
              value={form.end}
              onChange={(e) => set({ end: e.target.value })}
              className={`${inputClass} disabled:opacity-50`}
            />
          </Field>
        </div>

        {isAppointment && entryOutside(openRanges, form) && (
          <OutsideHoursNote text={q.outsideHours} />
        )}

        {isAppointment ? (
          <>
            <div className="relative">
              <Field label={q.client}>
                <input
                  type="text"
                  autoComplete="off"
                  value={form.client_name}
                  placeholder={q.clientPlaceholder}
                  onFocus={() => setClientFocus(true)}
                  onBlur={() => setTimeout(() => setClientFocus(false), 150)}
                  onChange={(e) => set({ client_name: e.target.value })}
                  className={inputClass}
                  maxLength={120}
                />
              </Field>
              {suggestions.length > 0 && (
                <ul className="absolute inset-x-0 top-full z-10 mt-1 max-h-48 overflow-y-auto rounded-xl border-2 border-[#FFD9B3] bg-white shadow-lg">
                  {suggestions.map((c, i) => (
                    <li key={`${c.client_name}-${c.pet_name}-${i}`}>
                      <button
                        type="button"
                        onPointerDown={(e) => e.preventDefault()}
                        onClick={() => {
                          set({
                            client_name: c.client_name ?? "",
                            client_email: c.client_email ?? form.client_email,
                            client_phone: c.client_phone ?? form.client_phone,
                            pet_name: c.pet_name ?? "",
                            pet_species: SPECIES.includes(String(c.pet_species ?? "").toLowerCase())
                              ? String(c.pet_species).toLowerCase()
                              : form.pet_species,
                          });
                          setClientFocus(false);
                        }}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-[#FFF7EF]"
                      >
                        <span className="truncate text-[#3B241B]">
                          <span className="font-semibold">{c.client_name ?? q.clientFallback}</span>
                          {c.pet_name ? ` · ${c.pet_name}` : ""}
                        </span>
                        {c.source === "pawpi" && (
                          <span className="flex-shrink-0 rounded-full bg-[#FFF1E2] px-2 py-0.5 text-[10px] font-bold text-[#B75D32]">
                            {q.pawpiClient}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label={q.email}>
                <input
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  value={form.client_email}
                  onChange={(e) => set({ client_email: e.target.value })}
                  className={inputClass}
                  maxLength={254}
                />
              </Field>
              <Field label={q.phone}>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  value={form.client_phone}
                  onChange={(e) => set({ client_phone: e.target.value })}
                  className={inputClass}
                  maxLength={40}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label={q.pet}>
                <input
                  type="text"
                  value={form.pet_name}
                  placeholder={q.petPlaceholder}
                  onChange={(e) => set({ pet_name: e.target.value })}
                  className={inputClass}
                  maxLength={80}
                />
              </Field>
              <Field label={q.species}>
                <select
                  value={form.pet_species}
                  onChange={(e) => set({ pet_species: e.target.value })}
                  className={inputClass}
                >
                  <option value="">{q.speciesNone}</option>
                  {SPECIES.map((s) => (
                    <option key={s} value={s}>
                      {q.speciesOptions[s]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {activeServices.length > 0 && (
              <Field label={q.service}>
                <select
                  value={form.service_id}
                  onChange={(e) => onService(e.target.value)}
                  className={inputClass}
                >
                  <option value="">{q.serviceNone}</option>
                  {activeServices.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </>
        ) : (
          <>
            <label className="flex items-center gap-2 text-sm text-[#3B241B]">
              <input
                type="checkbox"
                checked={form.allDay}
                onChange={(e) => set({ allDay: e.target.checked })}
                className="h-4 w-4 accent-[#FF6F61]"
              />
              {q.allDay}
            </label>
            <Field label={q.blockTitle}>
              <input
                type="text"
                value={form.title}
                placeholder={q.blockTitlePlaceholder}
                onChange={(e) => set({ title: e.target.value })}
                className={inputClass}
                maxLength={120}
              />
            </Field>
          </>
        )}

        <Field label={q.notes}>
          <textarea
            rows={2}
            value={form.notes}
            onChange={(e) => set({ notes: e.target.value })}
            className={inputClass}
            maxLength={2000}
          />
        </Field>

        {isAppointment && form.client_email.trim() && (
          <label className="flex items-center gap-2 text-sm text-[#3B241B]">
            <input
              type="checkbox"
              checked={form.notify}
              onChange={(e) => set({ notify: e.target.checked })}
              className="h-4 w-4 accent-[#FF6F61]"
            />
            {fill(q.notify, { name: form.client_name.trim() || q.clientFallback })}
          </label>
        )}

        {error && (
          <p role="alert" className="text-sm font-semibold text-[#B23B30]">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border-2 border-[#FFD9B3] bg-white px-4 py-2 text-sm font-semibold text-[#7A6254]"
          >
            {q.cancel}
          </button>
          <button
            type="submit"
            disabled={save.isPending}
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            style={{ backgroundColor: COLORS.coral }}
          >
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            {q.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// When a stored entry happens, on the provider's clock. A piece ending at midnight reads as "–24:00"-free
// "…, 09:00–00:00" of the same day; a multi-day block shows both ends.
function entryWhen(entry, timeZone, lang) {
  const s = zonedMinutes(entry.starts_at, timeZone);
  const e = zonedMinutes(entry.ends_at, timeZone);
  if (!s || !e) return "";
  if (s.date === e.date) return slotLabel(s.date, s.minutes, e.minutes, lang);
  const spanMin = (new Date(entry.ends_at) - new Date(entry.starts_at)) / 60000;
  if (e.minutes === 0 && spanMin <= 1440) return slotLabel(s.date, s.minutes, 1440, lang);
  const day = (d) => formatDate(d, lang, { weekday: "short", day: "numeric", month: "short" });
  return `${day(s.date)} ${hhmm(s.minutes)} – ${day(e.date)} ${hhmm(e.minutes)}`;
}

function Row({ label, value }) {
  if (!value) return null;
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-[#7A6254]">{label}</dt>
      <dd className="break-all text-right font-medium text-[#3B241B]">{value}</dd>
    </div>
  );
}

// A hand-added entry's detail: what was saved, with Edit and Delete.
export function EntryDetail({ providerId, entry, timeZone, onEdit, onClose }) {
  const { t, lang } = useProviderCopy(calendarCopy);
  const e = t.entry;
  const remove = useDeleteCalendarEntry(providerId);
  const [armed, setArmed] = useState(false);
  const when = entryWhen(entry, timeZone, lang);
  const isBlock = entry.kind === "block";
  const species = entry.pet_species && Object.hasOwn(t.quickAdd.speciesOptions, entry.pet_species)
    ? t.quickAdd.speciesOptions[entry.pet_species]
    : entry.pet_species;

  const onDelete = () => {
    if (!armed) {
      setArmed(true);
      return;
    }
    remove.mutate(
      { id: entry.id },
      {
        onSuccess: () => {
          toast.success(t.quickAdd.deleted);
          onClose();
        },
        onError: (err) => toast.error(calendarErrorText(err, t, lang, e.deleteFailed)),
      },
    );
  };

  return (
    <Modal label={e.aria} onClose={onClose} closeLabel={t.details.close}>
      <h2 className="pr-8 text-lg font-bold text-[#3B241B]">
        {isBlock
          ? entry.title || e.blocked
          : entry.pet_name || entry.client_name || t.entryFallback}
      </h2>
      <p className="text-sm text-[#7A6254]">{when}</p>
      <p className="mb-3 text-xs font-semibold text-[#B8A99D]">
        {isBlock ? e.blocked : e.addedByTeam}
      </p>
      <dl className="space-y-1.5 text-sm">
        {!isBlock && (
          <>
            <Row label={e.client} value={entry.client_name} />
            <Row label={e.email} value={entry.client_email} />
            <Row label={e.phone} value={entry.client_phone} />
            <Row label={e.pet} value={[entry.pet_name, species].filter(Boolean).join(" · ")} />
            <Row label={e.service} value={entry.service_name} />
          </>
        )}
        <Row label={e.notes} value={entry.notes} />
      </dl>
      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onEdit}
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold"
          style={{ backgroundColor: COLORS.coral, color: "#fff", borderColor: "transparent" }}
        >
          <Pencil className="h-3.5 w-3.5" />
          {e.edit}
        </button>
        <button
          type="button"
          onClick={onDelete}
          disabled={remove.isPending}
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
          style={{ backgroundColor: "#FBE6E4", color: "#B23B30", borderColor: "#F3C9C4" }}
        >
          <Trash2 className="h-3.5 w-3.5" />
          {armed ? e.confirmDelete : e.delete}
        </button>
      </div>
    </Modal>
  );
}

/**
 * Confirm a drag. `move` = { item, fromDate, toDate, fromStart, fromEnd, toStart, toEnd } (provider-local
 * dates + minutes); `item` is a PawPi booking or a hand-added entry piece. A PawPi booking's owner is told
 * by the server (bell + push); a hand-added appointment's client can be emailed.
 */
// The form's chosen time is outside the business hours (an all-day appointment always is, if hours are set).
function entryOutside(openRanges, form) {
  if (!openRanges) return false;
  const date = dateFromYmd(form.date);
  if (!date) return false;
  if (form.allDay) return isOutsideHours(openRanges, date, 0, 1440);
  const s = parseHhmm(form.start);
  let e = parseHhmm(form.end);
  if (s == null || e == null) return false;
  if (e === 0 && s > 0) e = 1440;
  if (e <= s) return false;
  return isOutsideHours(openRanges, date, s, e);
}

// "This is outside your hours" — informative only; saving is still allowed.
function OutsideHoursNote({ text }) {
  return (
    <p
      role="note"
      data-testid="outside-hours-note"
      className="mt-3 rounded-xl border border-[#F3C9C4] bg-[#FBE6E4] px-3 py-2 text-sm font-semibold text-[#8A2F26]"
    >
      {text}
    </p>
  );
}

export function MoveConfirm({ providerId, timeZone, move, openRanges, onDone, onCancel }) {
  const { t, lang } = useProviderCopy(calendarCopy);
  const m = t.move;
  const reschedule = useRescheduleBooking(providerId);
  const save = useSaveCalendarEntry(providerId);
  const [notify, setNotify] = useState(true);
  const it = move.item;
  const isEntry = Boolean(it._entry);
  const pending = reschedule.isPending || save.isPending;

  const { startsAt, endsAt } = useMemo(() => {
    const st = zonedToIso(move.toDate, move.toStart, timeZone);
    return {
      startsAt: st,
      endsAt: new Date(Date.parse(st) + (move.toEnd - move.toStart) * 60000).toISOString(),
    };
  }, [move, timeZone]);

  const name = isEntry
    ? it.kind === "block"
      ? it.title || t.blockFallback
      : it.pet_name || it.client_name || t.entryFallback
    : it.pet_name || t.bookingFallback;

  const confirm = () => {
    const done = {
      onSuccess: (res) => {
        toast.success(m.moved);
        if (isEntry && notify && it.client_email && res?.emailed && !res.emailed.sent) {
          toast.error(t.quickAdd.emailNotSent);
        }
        onDone();
      },
      onError: (err) => {
        toast.error(calendarErrorText(err, t, lang, m.failed));
        onCancel();
      },
    };
    if (isEntry) {
      save.mutate(
        {
          id: it.id,
          starts_at: startsAt,
          ends_at: endsAt,
          notify_client: Boolean(notify && it.kind === "appointment" && it.client_email),
          lang,
        },
        done,
      );
    } else {
      reschedule.mutate({ appointmentId: it.id, start_at: startsAt, end_at: endsAt }, done);
    }
  };

  return (
    <Modal label={m.aria} onClose={pending ? () => {} : onCancel} closeLabel={m.cancel}>
      <h2 className="pr-8 text-lg font-bold text-[#3B241B]">{m.title}</h2>
      <p className="mb-3 text-sm font-semibold text-[#3B241B]">{name}</p>
      <dl className="space-y-1.5 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-[#7A6254]">{m.from}</dt>
          <dd className="text-right text-[#7A6254] line-through">
            {slotLabel(move.fromDate, move.fromStart, move.fromEnd, lang)}
          </dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-[#7A6254]">{m.to}</dt>
          <dd className="text-right font-semibold text-[#3B241B]">
            {slotLabel(move.toDate, move.toStart, move.toEnd, lang)}
          </dd>
        </div>
      </dl>
      {(!isEntry || it.kind !== "block") &&
        isOutsideHours(openRanges, dateFromYmd(move.toDate), move.toStart, move.toEnd) && (
          <OutsideHoursNote text={m.outsideHours} />
        )}
      {!isEntry && (
        <p className="mt-3 text-xs text-[#7A6254]">
          {fill(m.notifyOwner, { name: it.owner_name || m.ownerFallback })}
        </p>
      )}
      {isEntry && it.kind === "appointment" && it.client_email && (
        <label className="mt-3 flex items-center gap-2 text-sm text-[#3B241B]">
          <input
            type="checkbox"
            checked={notify}
            onChange={(e) => setNotify(e.target.checked)}
            className="h-4 w-4 accent-[#FF6F61]"
          />
          {fill(m.notifyEmail, { name: it.client_name || t.quickAdd.clientFallback })}
        </label>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          className="rounded-xl border-2 border-[#FFD9B3] bg-white px-4 py-2 text-sm font-semibold text-[#7A6254] disabled:opacity-50"
        >
          {m.cancel}
        </button>
        <button
          type="button"
          onClick={confirm}
          disabled={pending}
          className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          style={{ backgroundColor: COLORS.coral }}
        >
          {pending && <Loader2 className="h-4 w-4 animate-spin" />}
          {m.confirm}
        </button>
      </div>
    </Modal>
  );
}
