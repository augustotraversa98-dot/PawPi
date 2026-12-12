import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import {
  MapPin,
  Plus,
  Pencil,
  Trash2,
  Clock,
  Phone,
  Loader2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  useProviderLocations,
  useCreateLocation,
  useUpdateLocation,
  useDeleteLocation,
} from "../hooks/useProviders";
import { COLORS } from "../lib/colors";
import { hoursToRows, rowsToHours, hoursSummary } from "../lib/hours";
import LocationHoursEditor from "./LocationHoursEditor";
import locationsCopy from "../i18n/locations";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";
import LocationMapPicker, { mapsConfigured } from "./LocationMapPicker";
import AdvancedSection from "./AdvancedSection";
import AddressMapPreview from "./AddressMapPreview";

// Locations management (c2b). Lists the provider's locations with add / edit /
// delete. NOTE the asymmetry vs services: a location DELETE is a HARD delete (the
// row is removed; past appointments are only unlinked via ON DELETE SET NULL) —
// the confirm copy makes that permanence clear. Loaded inside the shell, so
// providerId is always resolved.
export default function ProviderLocations({ providerId }) {
  const { t, lang } = useProviderCopy(locationsCopy);
  const failed = (fallback) => (err) =>
    toast.error(serverErrorMessage(err, lang, fallback, locationsCopy));
  const { data: locations, isLoading, isError, error } =
    useProviderLocations(providerId);

  const create = useCreateLocation(providerId);
  const update = useUpdateLocation(providerId);
  const del = useDeleteLocation(providerId);

  // null = closed; {} = add; { ...location } = edit.
  const [editing, setEditing] = useState(null);

  const onSubmit = (body) => {
    if (editing?.id != null) {
      update.mutate(
        { locationId: editing.id, ...body },
        {
          onSuccess: () => {
            toast.success(t.updated);
            setEditing(null);
          },
          onError: failed(t.saveFailed),
        },
      );
    } else {
      create.mutate(body, {
        onSuccess: () => {
          toast.success(t.added);
          setEditing(null);
        },
        onError: failed(t.addFailed),
      });
    }
  };

  const onDelete = (loc) => {
    if (window.confirm(fill(t.confirmDelete, { name: loc.name || t.thisLocation }))) {
      del.mutate(loc.id, {
        onSuccess: () => toast.success(t.deleted),
        onError: failed(t.deleteFailed),
      });
    }
  };

  const list = locations ?? [];
  const saving = create.isPending || update.isPending;

  return (
    <div className="px-4 py-5 md:px-8 md:py-7">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className="flex h-10 w-10 items-center justify-center rounded-xl"
            style={{ backgroundColor: COLORS.peach }}
          >
            <MapPin className="h-5 w-5" style={{ color: COLORS.terracotta }} />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[#3B241B]">{t.title}</h1>
            <p className="text-sm text-[#7A6254]">{t.subtitle}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setEditing({})}
          className="flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold text-white"
          style={{ backgroundColor: COLORS.coral }}
        >
          <Plus className="h-4 w-4" />
          {t.add}
        </button>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center gap-3 rounded-2xl border border-[#FFD9B3] bg-white px-6 py-16 text-[#7A6254]">
          <Loader2 className="h-5 w-5 animate-spin" style={{ color: COLORS.coral }} />
          {t.loading}
        </div>
      ) : isError ? (
        <div className="rounded-2xl border border-[#FFD9B3] bg-white px-6 py-16 text-center">
          <p className="font-semibold text-[#B23B30]">{t.loadErrorTitle}</p>
          <p className="mt-1 text-sm text-[#7A6254]">
            {serverErrorMessage(error, lang, t.tryAgain, locationsCopy)}
          </p>
        </div>
      ) : list.length === 0 ? (
        <div className="rounded-2xl border border-[#FFD9B3] bg-white px-6 py-16 text-center">
          <p className="text-base font-semibold text-[#3B241B]">{t.emptyTitle}</p>
          <p className="mt-1 text-sm text-[#7A6254]">{t.emptyBody}</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {list.map((loc) => {
            const summary = hoursSummary(loc.hours_json, lang);
            const busy = del.isPending && del.variables === loc.id;
            return (
              <div
                key={loc.id}
                className="rounded-2xl border border-[#FFD9B3] bg-white p-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-[#3B241B]">
                      {loc.name || t.unnamed}
                    </h3>
                    {loc.address && (
                      <p className="mt-0.5 text-sm text-[#7A6254]">
                        {loc.address}
                      </p>
                    )}
                    {(loc.address || (loc.lat != null && loc.lng != null)) && (
                      <div className="mt-2">
                        <AddressMapPreview
                          lat={loc.lat}
                          lng={loc.lng}
                          address={loc.address}
                          name={loc.name}
                          copy={t.form}
                          showMap={false}
                        />
                      </div>
                    )}
                  </div>
                  <div className="flex flex-shrink-0 items-center gap-2">
                    <RowButton
                      label={t.edit}
                      Icon={Pencil}
                      onClick={() => setEditing(loc)}
                      disabled={busy}
                      variant="muted"
                    />
                    <RowButton
                      label={t.delete}
                      Icon={Trash2}
                      onClick={() => onDelete(loc)}
                      disabled={busy}
                      variant="danger"
                    />
                  </div>
                </div>

                <div className="mt-3 space-y-1.5 text-sm text-[#7A6254]">
                  {loc.phone && (
                    <p className="flex items-center gap-2">
                      <Phone className="h-3.5 w-3.5" />
                      {loc.phone}
                    </p>
                  )}
                  {summary && (
                    <p className="flex items-start gap-2">
                      <Clock className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
                      {summary}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <LocationFormModal
          location={editing.id != null ? editing : null}
          // The business's only location uses the business hours (Horario de atención) instead of its own.
          soleLocation={editing.id != null ? list.length <= 1 : list.length === 0}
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

// Parse an optional coordinate text input. Returns { value } (undefined when
// blank) or { error }. Mirrors invalidLocationFields server-side.
function parseCoord(raw, { min, max }) {
  const str = String(raw ?? "").trim();
  if (str === "") return { value: undefined };
  const value = Number(str);
  if (!Number.isFinite(value) || value < min || value > max) {
    return { error: true };
  }
  return { value };
}

// Add / edit form in a lightweight modal. hours_json is edited per weekday
// (LocationHoursEditor); lat/lng are plain numeric inputs (no map this ticket) and are
// validated client-side before any request. An empty hours editor never blocks.
function LocationFormModal({ location, soleLocation = false, onClose, onSubmit, saving }) {
  const { t, lang } = useProviderCopy(locationsCopy);
  const isEdit = location != null;
  const {
    register,
    handleSubmit,
    reset,
    setError,
    setValue,
    getValues,
    watch,
    formState: { errors },
  } = useForm({
    defaultValues: { name: "", address: "", phone: "", lat: "", lng: "" },
  });
  const [hourRows, setHourRows] = useState(() => hoursToRows(null));

  // The pin (map) and the lat/lng inputs share state: watch the inputs to position the pin, and
  // write a clicked/dragged pin back into the inputs via setValue — so both always stay in sync.
  const rawLat = watch("lat");
  const rawLng = watch("lng");
  const watchedLat = Number(rawLat);
  const watchedLng = Number(rawLng);
  const filled = (v) => v != null && String(v).trim() !== "";
  const onPick = ({ lat, lng }) => {
    setValue("lat", String(lat), { shouldDirty: true });
    setValue("lng", String(lng), { shouldDirty: true });
  };

  // Address → map. When the vet finishes typing an address (the field loses focus, or they press
  // save), we look it up once on the map and fill the coordinates for them, so clients get a working
  // "open in Google Maps / Apple Maps" link and the place shows up in near-me search. No button, no
  // coordinates to type. lookedUp = the address the current coordinates belong to.
  const lookedUp = useRef(null);
  const pending = useRef(null);
  const [geo, setGeo] = useState({ status: "idle" });
  const watchedAddress = watch("address");

  const lookUp = (raw) => {
    const address = String(raw ?? "").trim();
    if (!address || address === lookedUp.current) return pending.current;
    lookedUp.current = address;
    setGeo({ status: "searching" });
    const run = (async () => {
      try {
        const res = await fetch("/api/geocode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ address, lang }),
        });
        const data = res.ok ? await res.json() : null;
        if (lookedUp.current !== address) return; // a newer address took over
        if (data?.result) {
          setValue("lat", String(data.result.lat), { shouldDirty: true });
          setValue("lng", String(data.result.lng), { shouldDirty: true });
          setGeo({ status: "found", label: data.result.label });
        } else if (res.ok) {
          // The address changed and the map doesn't know it: drop the old pin rather than keep a wrong one.
          setValue("lat", "", { shouldDirty: true });
          setValue("lng", "", { shouldDirty: true });
          setGeo({ status: "notFound" });
        } else {
          lookedUp.current = null; // let a later blur or save retry
          setGeo({ status: "error" });
        }
      } catch {
        if (lookedUp.current === address) lookedUp.current = null;
        setGeo({ status: "error" });
      }
    })();
    pending.current = run;
    return run;
  };

  useEffect(() => {
    reset({
      name: location?.name ?? "",
      address: location?.address ?? "",
      phone: location?.phone ?? "",
      lat: location?.lat != null ? String(location.lat) : "",
      lng: location?.lng != null ? String(location.lng) : "",
    });
    setHourRows(hoursToRows(location?.hours_json));
    const hasCoords = location?.lat != null && location?.lng != null;
    lookedUp.current = hasCoords ? String(location?.address ?? "").trim() || null : null;
    pending.current = null;
    setGeo({ status: "idle" });
    // An older location with an address but no pin: find it now, so saving links it to the map.
    if (location?.address && !hasCoords) lookUp(location.address);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location, reset]);

  const submit = async (formValues) => {
    // Saved straight after typing: finish the map lookup first so the coordinates go with it.
    const typed = String(formValues.address ?? "").trim();
    if (typed) await lookUp(typed);
    else if (pending.current) await pending.current;
    const values = getValues();
    const lat = parseCoord(values.lat, { min: -90, max: 90 });
    if (lat.error) {
      setError("lat", { type: "validate" });
      return;
    }
    const lng = parseCoord(values.lng, { min: -180, max: 180 });
    if (lng.error) {
      setError("lng", { type: "validate" });
      return;
    }

    const body = {
      name: values.name.trim(),
      address: values.address.trim(),
      phone: values.phone.trim(),
      lat: lat.value ?? null,
      lng: lng.value ?? null,
      // A sole location's hours come from the business hours on the server (locationHoursSync).
      hours_json: soleLocation ? null : rowsToHours(hourRows) ?? null,
    };
    onSubmit(body);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? t.form.editTitle : t.form.addTitle}
    >
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-7 shadow-xl">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-xl font-bold text-[#3B241B]">
            {isEdit ? t.form.editTitle : t.form.addTitle}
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
          <Field label={t.form.name} hint={t.form.optional}>
            <input
              type="text"
              placeholder={t.form.namePlaceholder}
              {...register("name")}
              className={inputCls}
            />
          </Field>

          <Field label={t.form.address} hint={t.form.optional}>
            <input
              type="text"
              placeholder={t.form.addressPlaceholder}
              {...register("address", { onBlur: (e) => lookUp(e.target.value) })}
              className={inputCls}
            />
            <AddressMapStatus
              geo={geo}
              lat={watchedLat}
              lng={watchedLng}
              hasLat={filled(rawLat)}
              hasLng={filled(rawLng)}
              address={watchedAddress}
              name={watch("name")}
              copy={t.form}
            />
          </Field>

          {/* Less-common fields (Phase 3): still submit their values when collapsed. */}
          <AdvancedSection>
            <Field label={t.form.phone} hint={t.form.optional}>
              <input
                type="text"
                placeholder={t.form.phonePlaceholder}
                {...register("phone")}
                className={inputCls}
              />
            </Field>

            <div>
              <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#3B241B]">
                <MapPin className="h-4 w-4 text-[#B8A99D]" />
                {t.form.pin}
                <span className="text-xs font-normal text-[#B8A99D]">
                  {mapsConfigured() ? t.form.pinHint : t.form.optional}
                </span>
              </p>
              <LocationMapPicker
                lat={watchedLat}
                lng={watchedLng}
                onPick={onPick}
              />
              {mapsConfigured() && (
                <p className="mb-3 mt-1.5 text-xs text-[#B8A99D]">{t.form.pinSync}</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Field
                label={t.form.latitude}
                hint={t.form.optional}
                error={errors.lat && t.form.latitudeRange}
              >
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="40.7128"
                  {...register("lat")}
                  className={inputCls}
                />
              </Field>
              <Field
                label={t.form.longitude}
                hint={t.form.optional}
                error={errors.lng && t.form.longitudeRange}
              >
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="-74.0060"
                  {...register("lng")}
                  className={inputCls}
                />
              </Field>
            </div>

            <div>
              <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#3B241B]">
                <Clock className="h-4 w-4 text-[#B8A99D]" />
                {t.form.hours}
                <span className="text-xs font-normal text-[#B8A99D]">{t.form.optional}</span>
              </p>
              {soleLocation ? (
                <p className="rounded-xl border border-[#FFE7CE] bg-[#FFF7EF] px-3 py-2.5 text-sm text-[#7A6254]">
                  {t.form.hoursFromBusiness}{" "}
                  <a
                    href="/provider/availability"
                    className="font-semibold text-[#3B241B] underline"
                  >
                    {t.form.hoursFromBusinessLink}
                  </a>
                </p>
              ) : (
                <LocationHoursEditor rows={hourRows} onChange={setHourRows} />
              )}
            </div>
          </AdvancedSection>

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
              {isEdit ? t.form.save : t.form.addTitle}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// What the map found for the typed address, under the field.
function AddressMapStatus({ geo, lat, lng, hasLat, hasLng, address, name, copy }) {
  const hasPin = hasLat && hasLng && Number.isFinite(lat) && Number.isFinite(lng);
  const typed = String(address ?? "").trim();
  if (geo.status === "searching") {
    return (
      <p className="mt-2 flex items-center gap-2 text-xs text-[#7A6254]" role="status">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {copy.mapSearching}
      </p>
    );
  }
  if (!typed && !hasPin) return null;
  const note =
    geo.status === "found"
      ? fill(copy.mapFound, { place: geo.label })
      : geo.status === "notFound"
        ? copy.mapNotFound
        : geo.status === "error"
          ? copy.mapError
          : null;
  const noteCls =
    geo.status === "found" ? "text-[#3B241B]" : "text-[#B23B30]";
  return (
    <div className="mt-2 space-y-2" role="status">
      {note && <p className={`text-xs font-semibold ${noteCls}`}>{note}</p>}
      {(hasPin || typed) && (
        <AddressMapPreview
          lat={hasPin ? lat : null}
          lng={hasPin ? lng : null}
          address={typed}
          name={name}
          copy={copy}
        />
      )}
    </div>
  );
}

function RowButton({ label, Icon, onClick, disabled, variant }) {
  const styles = {
    primary: { backgroundColor: COLORS.coral, color: "#fff", border: "transparent" },
    danger: { backgroundColor: "#FBE6E4", color: "#B23B30", border: "#F3C9C4" },
    muted: { backgroundColor: "#FFF7EF", color: "#7A6254", border: "#FFD9B3" },
  }[variant];
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50"
      style={{
        backgroundColor: styles.backgroundColor,
        color: styles.color,
        borderColor: styles.border,
      }}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

function Field({ label, error, hint, required, children }) {
  return (
    <div>
      <label className="mb-1 flex items-center gap-2 text-sm font-semibold text-[#3B241B]">
        {label}
        {required && <span style={{ color: COLORS.coral }}>*</span>}
        {hint && <span className="text-xs font-normal text-[#B8A99D]">{hint}</span>}
      </label>
      {children}
      {error && (
        <p className="mt-1 text-xs font-semibold text-[#B23B30]">{error}</p>
      )}
    </div>
  );
}
