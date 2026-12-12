import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { Plus, Pencil, Trash2, Loader2, X, Info, Copy } from "lucide-react";
import { toast } from "sonner";
import {
  useProvider,
  useUpdateProviderProfile,
  useAvailabilityWindows,
  useCreateAvailabilityWindow,
  useUpdateAvailabilityWindow,
  useDeleteAvailabilityWindow,
} from "../hooks/useProviders";
import { COLORS } from "../lib/colors";
import { WEEKDAYS, weekdayName } from "../lib/hours";
import availabilityCopy from "../i18n/availability";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, plural } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";

// Open-hours editor. Sets the open days & hours + time zone the slot engine generates over
// (slot LENGTH now comes from each service's duration — Phase 1 — so no slot-length control
// here). Embedded in the Business Profile "Open hours" section (Phase 2). MVP scope:
// PROVIDER-WIDE windows only — per-staff / per-capability / per-location windows are surfaced
// as a note (not hidden) but edited elsewhere. providerId is always resolved by the caller.

// 'HH:MM:SS' | 'HH:MM' → 'HH:MM' for the native time input; blank stays blank.
function toHHMM(t) {
  return t ? String(t).slice(0, 5) : "";
}

// A curated, ordered short list of zones for the launch markets, always merged with whatever the
// platform exposes and the provider's own current zone — so the select is never missing the
// value it needs to display.
const COMMON_ZONES = [
  "America/Argentina/Buenos_Aires",
  "America/Montevideo", // i18n-ok: time zone ids
  "America/Santiago",
  "America/Sao_Paulo",
  "America/Bogota", // i18n-ok: time zone ids
  "America/Mexico_City",
  "America/New_York",
  "America/Chicago", // i18n-ok: time zone ids
  "America/Denver",
  "America/Los_Angeles",
  "Europe/Madrid", // i18n-ok: time zone ids
  "Europe/London",
  "UTC",
];

// "America/Argentina/Buenos_Aires" → "Buenos Aires (America/Argentina)": the city first, readable.
function zoneLabel(zone) {
  const parts = String(zone).split("/");
  if (parts.length < 2) return zone;
  const city = parts.pop().replace(/_/g, " ");
  return `${city} (${parts.join("/").replace(/_/g, " ")})`;
}

function useTimeZoneOptions(current) {
  return useMemo(() => {
    let all = [];
    try {
      if (typeof Intl.supportedValuesOf === "function") {
        all = Intl.supportedValuesOf("timeZone");
      }
    } catch {
      all = [];
    }
    const merged = new Set([
      ...COMMON_ZONES,
      ...all,
      ...(current ? [current] : []),
    ]);
    return Array.from(merged);
  }, [current]);
}

export default function ProviderAvailability({ providerId }) {
  const { t, lang } = useProviderCopy(availabilityCopy);
  const errorText = (err, fallback) =>
    serverErrorMessage(err, lang, fallback, availabilityCopy);
  const { data: providerData } = useProvider(providerId);
  const currentZone = providerData?.provider?.time_zone ?? "";

  const { data, isLoading, isError, error } = useAvailabilityWindows(providerId);
  const windows = data?.windows ?? [];
  const scopedCount = data?.scoped_count ?? 0;

  const updateProfile = useUpdateProviderProfile(providerId);
  const create = useCreateAvailabilityWindow(providerId);
  const update = useUpdateAvailabilityWindow(providerId);
  const del = useDeleteAvailabilityWindow(providerId);

  const zoneOptions = useTimeZoneOptions(currentZone);

  // null = closed; { weekday } = add for that day; { ...window } = edit.
  const [editing, setEditing] = useState(null);

  const onZoneChange = (time_zone) => {
    if (!time_zone || time_zone === currentZone) return;
    updateProfile.mutate(
      { time_zone },
      {
        onSuccess: () => toast.success(t.done.zone),
        onError: (err) => toast.error(errorText(err, t.failed.zone)),
      },
    );
  };

  const onSubmit = (body) => {
    if (editing?.id != null) {
      update.mutate(
        { availabilityId: editing.id, ...body },
        {
          onSuccess: () => {
            toast.success(t.done.updated);
            setEditing(null);
          },
          onError: (err) => toast.error(errorText(err, t.failed.update)),
        },
      );
    } else {
      create.mutate(body, {
        onSuccess: () => {
          toast.success(t.done.added);
          setEditing(null);
        },
        onError: (err) => toast.error(errorText(err, t.failed.add)),
      });
    }
  };

  const onDelete = (w) => {
    const question = fill(t.confirmDelete, {
      start: toHHMM(w.start_time),
      end: toHHMM(w.end_time),
    });
    if (window.confirm(question)) {
      del.mutate(w.id, {
        onSuccess: () => toast.success(t.done.deleted),
        onError: (err) => toast.error(errorText(err, t.failed.delete)),
      });
    }
  };

  // Group windows by weekday (0=Mon..6=Sun) so each day lists only its own windows.
  const byDay = useMemo(() => {
    const map = {};
    for (const w of windows) {
      (map[w.weekday] ??= []).push(w);
    }
    return map;
  }, [windows]);

  const saving = create.isPending || update.isPending;

  // Weekdays (Tue–Fri) with no hours yet: where "copy Monday's hours" writes.
  const emptyWeekdays = [1, 2, 3, 4].filter((d) => !(byDay[d]?.length > 0));
  const onCopyMonday = async () => {
    const monday = (byDay[0] ?? []).filter((w) => w.active);
    try {
      for (const weekday of emptyWeekdays) {
        for (const w of monday) {
          await create.mutateAsync({
            weekday,
            start_time: toHHMM(w.start_time),
            end_time: toHHMM(w.end_time),
            active: true,
          });
        }
      }
      toast.success(t.done.copied);
    } catch (err) {
      toast.error(errorText(err, t.failed.add));
    }
  };

  return (
    <div>
      <p className="mb-6 text-sm text-[#7A6254]">{t.intro}</p>

      {scopedCount > 0 && (
        <div className="mb-6 flex items-start gap-2 rounded-2xl border border-[#FFD9B3] bg-[#FFF7EF] px-4 py-3 text-sm text-[#7A6254]">
          <Info className="mt-0.5 h-4 w-4 flex-shrink-0 text-[#B75D32]" />
          <span>{plural(t.scoped, scopedCount, lang)}</span>
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center gap-3 rounded-2xl border border-[#FFD9B3] bg-white px-6 py-16 text-[#7A6254]">
          <Loader2 className="h-5 w-5 animate-spin" style={{ color: COLORS.coral }} />
          {t.loading}
        </div>
      ) : isError ? (
        <div className="rounded-2xl border border-[#FFD9B3] bg-white px-6 py-16 text-center">
          <p className="font-semibold text-[#B23B30]">{t.loadError}</p>
          <p className="mt-1 text-sm text-[#7A6254]">
            {errorText(error, t.tryAgain)}
          </p>
        </div>
      ) : (
        // One compact table: a row per day, its hours as chips, and one "add" button. (It used to be seven large
        // cards.) Monday's row offers to copy its hours to the other weekdays, the most common set-up.
        <div className="divide-y divide-[#FFF1E2] rounded-2xl border border-[#FFD9B3] bg-white">
          {WEEKDAYS.map((day, weekday) => {
            const dayWindows = byDay[weekday] ?? [];
            const canCopy = weekday === 0 && dayWindows.length > 0 && emptyWeekdays.length > 0;
            return (
              <div key={day.key} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="w-24 text-base font-bold text-[#3B241B]">
                  {weekdayName(day.key, lang)}
                </span>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  {dayWindows.length === 0 ? (
                    <span className="text-sm text-[#7A6254]">{t.closed}</span>
                  ) : (
                    dayWindows.map((w) => {
                      const busy = del.isPending && del.variables === w.id;
                      return (
                        <span
                          key={w.id}
                          className="inline-flex items-center gap-1 rounded-xl bg-[#FFF7EF] py-1 pl-3 pr-1"
                        >
                          <span
                            className={`text-base font-semibold ${w.active ? "text-[#3B241B]" : "text-[#B8A99D] line-through"}`}
                          >
                            {toHHMM(w.start_time)} – {toHHMM(w.end_time)}
                          </span>
                          {!w.active && (
                            <span className="text-xs font-semibold text-[#B75D32]">{t.off}</span>
                          )}
                          <IconButton label={t.edit} Icon={Pencil} onClick={() => setEditing(w)} disabled={busy} />
                          <IconButton label={t.delete} Icon={Trash2} onClick={() => onDelete(w)} disabled={busy} danger />
                        </span>
                      );
                    })
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canCopy && (
                    <button
                      type="button"
                      onClick={onCopyMonday}
                      disabled={create.isPending}
                      className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm font-semibold disabled:opacity-60"
                      style={{ backgroundColor: "#FFF7EF", color: "#B75D32", borderColor: "#FFD9B3" }}
                    >
                      <Copy className="h-4 w-4" />
                      {t.copyWeekdays}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditing({ weekday })}
                    className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm font-semibold"
                    style={{ backgroundColor: "#FFF7EF", color: "#7A6254", borderColor: "#FFD9B3" }}
                  >
                    <Plus className="h-4 w-4" />
                    {t.addHours}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Time zone */}
      <div className="mt-6 rounded-2xl border border-[#FFD9B3] bg-white p-5">
        <label
          htmlFor="availability-timezone"
          className="mb-1 block text-sm font-semibold text-[#3B241B]"
        >
          {t.timeZone}
        </label>
        <p className="mb-3 text-xs text-[#7A6254]">{t.timeZoneHint}</p>
        <select
          id="availability-timezone"
          aria-label={t.timeZone}
          value={currentZone}
          onChange={(e) => onZoneChange(e.target.value)}
          disabled={updateProfile.isPending || !currentZone}
          className="w-full max-w-xs rounded-lg border-2 border-[#FFD9B3] bg-[#FFF7EF] px-2 py-1.5 text-sm text-[#3B241B] outline-none focus:border-[#FF6F61] disabled:opacity-60"
        >
          {zoneOptions.map((z) => (
            <option key={z} value={z}>
              {zoneLabel(z)}
            </option>
          ))}
        </select>
      </div>

      {editing && (
        <WindowFormModal
          window={editing.id != null ? editing : null}
          weekday={editing.weekday}
          onClose={() => setEditing(null)}
          onSubmit={onSubmit}
          saving={saving}
        />
      )}
    </div>
  );
}

const inputCls =
  "w-full rounded-xl border-2 border-[#FFD9B3] bg-[#FFF7EF] px-3 py-2.5 text-sm text-[#3B241B] outline-none focus:border-[#FF6F61]";
// Time fields are sized for "09:00", not stretched across the dialog.
const timeCls =
  "w-32 rounded-lg border-2 border-[#FFD9B3] bg-[#FFF7EF] px-2 py-1.5 text-base text-[#3B241B] outline-none focus:border-[#FF6F61]";

// Add / edit one window. weekday, start/end (native time inputs), slot length, and an enabled
// toggle. Client-side guards start<end before any request (mirrors the server 400).
function WindowFormModal({ window: win, weekday, onClose, onSubmit, saving }) {
  const { t, lang } = useProviderCopy(availabilityCopy);
  const isEdit = win != null;
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm({
    defaultValues: {
      weekday: 0,
      start_time: "09:00",
      end_time: "18:00",
      active: true,
    },
  });

  useEffect(() => {
    reset({
      weekday: win ? win.weekday : (weekday ?? 0),
      start_time: win ? toHHMM(win.start_time) : "09:00",
      end_time: win ? toHHMM(win.end_time) : "18:00",
      active: win ? win.active : true,
    });
  }, [win, weekday, reset]);

  const submit = (values) => {
    if (!(values.start_time < values.end_time)) {
      setError("end_time", {
        type: "validate",
        // i18n-ok: a dictionary key, looked up at render so it follows the language
        message: "endAfterStart",
      });
      return;
    }
    onSubmit({
      weekday: Number(values.weekday),
      start_time: values.start_time,
      end_time: values.end_time,
      active: Boolean(values.active),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? t.editHours : t.addHours}
    >
      <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-xl">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-xl font-bold text-[#3B241B]">
            {isEdit ? t.editHours : t.addHours}
            {!isEdit && WEEKDAYS[weekday] ? ` · ${weekdayName(WEEKDAYS[weekday].key, lang)}` : ""}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.form.close}
            className="rounded-lg p-1.5 text-[#7A6254] hover:bg-[#FFF7EF]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit(submit)} className="space-y-4">
          {/* The day was chosen by tapping its row; only an edit can move hours to another day. */}
          {isEdit && (
          <Field label={t.form.day}>
            <select
              aria-label={t.form.day}
              {...register("weekday")}
              className={inputCls}
            >
              {WEEKDAYS.map((day, i) => (
                <option key={day.key} value={i}>
                  {weekdayName(day.key, lang)}
                </option>
              ))}
            </select>
          </Field>
          )}

          <div>
            <div className="flex flex-wrap items-center gap-3 text-base font-semibold text-[#3B241B]">
              <label className="flex items-center gap-2">
                {t.form.start}
                <input type="time" aria-label={t.form.startAria} {...register("start_time")} className={timeCls} />
              </label>
              <label className="flex items-center gap-2">
                {t.form.end}
                <input type="time" aria-label={t.form.endAria} {...register("end_time")} className={timeCls} />
              </label>
            </div>
            {errors.end_time && (
              <p className="mt-1 text-xs font-semibold text-[#B23B30]">{t.rules[errors.end_time.message]}</p>
            )}
          </div>

          {/* Only an hour that was switched off shows the switch; new hours are always bookable. */}
          {isEdit && !win.active && (
            <label className="flex items-center gap-2 text-sm font-semibold text-[#3B241B]">
              <input type="checkbox" {...register("active")} />
              {t.form.enabled}
            </label>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border-2 border-[#FFD9B3] bg-[#FFF7EF] px-4 py-2.5 text-sm font-bold text-[#7A6254]"
            >
              {t.form.cancel}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold text-white transition-opacity disabled:opacity-60"
              style={{ backgroundColor: COLORS.coral }}
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {isEdit ? t.form.save : t.addHours}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function IconButton({ label, Icon, onClick, disabled, danger }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-50 ${
        danger ? "text-[#B23B30] hover:bg-[#FBE6E4]" : "text-[#7A6254] hover:bg-white"
      }`}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

function Field({ label, error, children }) {
  return (
    <div>
      <label className="mb-1 block text-sm font-semibold text-[#3B241B]">
        {label}
      </label>
      {children}
      {error && (
        <p className="mt-1 text-xs font-semibold text-[#B23B30]">{error}</p>
      )}
    </div>
  );
}
