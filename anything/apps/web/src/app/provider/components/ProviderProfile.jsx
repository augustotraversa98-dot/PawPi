import { useEffect } from "react";
import { Link, Navigate } from "react-router";
import { useForm } from "react-hook-form";
import {
  Building2,
  Save,
  Globe,
  EyeOff,
  Check,
  Loader2,
  Layers,
  Clock,
  ChevronRight,
} from "lucide-react";
import { toast } from "sonner";
import {
  useProvider,
  useUpdateProviderProfile,
  useSetProviderStatus,
  useProviderCapabilities,
  useAddCapability,
  useRemoveCapability,
} from "../hooks/useProviders";
import { COLORS } from "../lib/colors";
import BusinessQuickSetup from "./BusinessQuickSetup";
import { PROVIDER_TYPES } from "../lib/providerTypes";
import { groupedCapabilityOptions } from "../lib/capabilityGroups";
import profileCopy from "../i18n/profile";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";

import { capabilityName, providerTypeOption, sectionName } from "../i18n/lib/labels";
import { serverErrorMessage } from "../i18n/lib/serverError";
import AdvancedSection from "./AdvancedSection";
import ImageUploader from "./ImageUploader";

// Profile screen — load the provider, edit profile fields, and publish/unpublish.
// Loaded inside the shell so providerId is always resolved. Saves send ONLY the
// changed fields (PATCH whitelist); a 409 slug clash surfaces inline.
const EDITABLE = [
  "name",
  "provider_type",
  "bio",
  "logo_url",
  "slug",
  // Public business links (ticket 2.20).
  "website_url",
  "instagram_url",
  "facebook_url",
  "google_maps_url",
];

// Normalize a stored value to a controlled-input string so empty diffs cleanly.
const asStr = (v) => (v == null ? "" : String(v));

// Build the form seed from EDITABLE so the field list lives in ONE place.
const seedFrom = (p) =>
  Object.fromEntries(EDITABLE.map((f) => [f, asStr(p?.[f])]));

export default function ProviderProfile({ providerId }) {
  const { t, lang } = useProviderCopy(profileCopy);
  const { data, isLoading, isError, error } = useProvider(providerId);
  const provider = data?.provider;

  const update = useUpdateProviderProfile(providerId);
  const setStatus = useSetProviderStatus(providerId);
  // The auto-confirm toggle saves instantly (like publish), so it uses its own mutation
  // instance to keep its pending state separate from the profile-form Save button.
  const bookingSettings = useUpdateProviderProfile(providerId);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    setValue,
    watch,
    formState: { errors, isDirty },
  } = useForm({
    defaultValues: seedFrom(null),
  });

  // Opening hours moved to their own page (Agenda → Horario de atención); old /provider/profile#hours links go there.
  const hoursLinked = typeof window !== "undefined" && window.location.hash === "#hours";

  // Seed the form once the provider loads (and whenever it changes after a save).
  useEffect(() => {
    if (provider) {
      reset(seedFrom(provider));
    }
  }, [provider, reset]);

  const onSave = (values) => {
    // Diff against the loaded provider — send only what actually changed so the
    // backend never gets a no-op PATCH (which would 400 "No updatable fields").
    const changes = {};
    for (const field of EDITABLE) {
      const next = values[field]?.trim?.() ?? values[field];
      if (next !== asStr(provider?.[field])) changes[field] = next;
    }
    if (Object.keys(changes).length === 0) {
      toast(t.noChanges);
      return;
    }
    update.mutate(changes, {
      onSuccess: (p) => {
        reset(seedFrom(p));
        toast.success(t.saved);
      },
      onError: (err) => {
        const sent = err?.message || "";
        // Surface a slug clash inline (and as a toast) — the most common 409/400. The field keeps the
        // server's text and translates it where it is shown.
        if (/slug/i.test(sent)) setError("slug", { type: "server", message: sent });
        toast.error(serverErrorMessage(err, lang, t.saveFailed, profileCopy));
      },
    });
  };

  const isPublished = provider?.status === "published";
  const onToggleStatus = () => {
    const next = isPublished ? "draft" : "published";
    setStatus.mutate(next, {
      onSuccess: () => {
        toast.success(next === "published" ? t.published : t.unpublished);
      },
      onError: (err) =>
        toast.error(serverErrorMessage(err, lang, t.statusFailed, profileCopy)),
    });
  };

  const autoConfirm = provider?.auto_confirm_bookings === true;
  const onToggleAutoConfirm = () => {
    const next = !autoConfirm;
    bookingSettings.mutate(
      { auto_confirm_bookings: next },
      {
        onSuccess: () =>
          toast.success(next ? t.autoConfirmOn : t.autoConfirmOff),
        onError: (err) =>
          toast.error(serverErrorMessage(err, lang, t.bookingSettingsFailed, profileCopy)),
      },
    );
  };

  if (hoursLinked) return <Navigate to="/provider/availability" replace />;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-3 px-8 py-20 text-[#7A6254]">
        <Loader2 className="h-5 w-5 animate-spin" style={{ color: COLORS.coral }} />
        {t.loading}
      </div>
    );
  }
  if (isError || !provider) {
    return (
      <div className="px-8 py-20 text-center">
        <p className="font-semibold text-[#B23B30]">{t.loadErrorTitle}</p>
        <p className="mt-1 text-sm text-[#7A6254]">
          {serverErrorMessage(error, lang, t.tryAgain, profileCopy)}
        </p>
      </div>
    );
  }

  return (
    <div className="px-4 py-5 md:px-8 md:py-7">
      <div className="mb-6 flex items-center gap-3">
        <div
          className="flex h-10 w-10 items-center justify-center rounded-xl"
          style={{ backgroundColor: COLORS.peach }}
        >
          <Building2 className="h-5 w-5" style={{ color: COLORS.terracotta }} />
        </div>
        <div className="flex-1">
          <h1 className="text-2xl font-bold text-[#3B241B]">{t.title}</h1>
          <p className="text-sm text-[#7A6254]">{t.subtitle}</p>
        </div>
      </div>

      {/* Order = what a business does first: is it visible, its basic data, what it offers, how bookings work.
          The old header "Import from the web" button did a smaller version of "From my website" below, so it was
          removed; the hours moved to Agenda → Horario de atención. */}
      <StatusCard
        isPublished={isPublished}
        onToggle={onToggleStatus}
        pending={setStatus.isPending}
      />

      {/* "Set up your business for you": open for a business that has not written anything yet, a single closed
          row after that. */}
      <div className="mt-4 rounded-2xl border border-[#FFD9B3] bg-white p-4">
        <AdvancedSection label={t.quickSetup} defaultOpen={!provider.bio && !provider.logo_url}>
          <BusinessQuickSetup providerId={providerId} provider={provider} />
        </AdvancedSection>
      </div>

      <form
        onSubmit={handleSubmit(onSave)}
        className="mt-4 space-y-5 rounded-2xl border border-[#FFD9B3] bg-white p-6"
      >
        <h2 className="text-lg font-bold text-[#3B241B]">{t.form.heading}</h2>
        <Field label={t.form.name} error={errors.name && t.form.nameRequired} required>
          <input
            type="text"
            {...register("name", {
              required: true,
              validate: (v) => v.trim().length > 0,
            })}
            className={inputCls}
          />
        </Field>

        <Field
          label={t.form.type}
          error={errors.provider_type && t.form.typeRequired}
          required
        >
          <select
            aria-label={t.form.type}
            {...register("provider_type", { required: true })}
            className={inputCls}
          >
            {PROVIDER_TYPES.map(({ value }) => (
              <option key={value} value={value}>
                {providerTypeOption(value, lang)}
              </option>
            ))}
          </select>
        </Field>

        <Field label={t.form.bio} hint={t.form.bioHint}>
          <textarea rows={3} {...register("bio")} className={`${inputCls} resize-y`} />
        </Field>

        {/* A real picture upload (it was a box asking for the logo's web address). */}
        <div>
          <input type="hidden" {...register("logo_url")} />
          {/* The uploader prints its own "Logo" label; the hint goes under it. */}
          <ImageUploader
            value={watch("logo_url") ? [watch("logo_url")] : []}
            max={1}
            label={t.form.logo}
            onChange={(urls) => setValue("logo_url", urls[0] ?? "", { shouldDirty: true })}
          />
          <p className="mt-1 text-xs text-[#7A6254]">{t.form.logoHint}</p>
        </div>

        {/* Links shown on the business's PawPi page and website as buttons. Collapsed: all optional. */}
        <AdvancedSection label={t.form.publicLinks}>
          <p className="text-sm text-[#7A6254]">{t.form.publicLinksBody}</p>
          {/* Public business links (ticket 2.20) — optional. */}
          <Field label={t.form.website} hint={t.form.optional}>
            <input type="text" {...register("website_url")} className={inputCls} placeholder="https://…" />
          </Field>
          <Field label={t.form.instagram} hint={t.form.optional}>
            <input type="text" {...register("instagram_url")} className={inputCls} placeholder="https://instagram.com/…" />
          </Field>
          <Field label={t.form.facebook} hint={t.form.optional}>
            <input type="text" {...register("facebook_url")} className={inputCls} placeholder="https://facebook.com/…" />
          </Field>
          <Field label={t.form.googleMaps} hint={t.form.optional}>
            <input type="text" {...register("google_maps_url")} className={inputCls} placeholder="https://maps.google.com/…" />
          </Field>

          {/* The page address (it was "Identificador del enlace (slug)", first in this box). Rarely changed. */}
          {/* Public business links (ticket 2.20) — optional. */}
          <Field label={t.form.website} hint={t.form.optional}>
            <input type="text" {...register("website_url")} className={inputCls} placeholder="https://…" />
          </Field>
          <Field label={t.form.instagram} hint={t.form.optional}>
            <input type="text" {...register("instagram_url")} className={inputCls} placeholder="https://instagram.com/…" />
          </Field>
          <Field label={t.form.facebook} hint={t.form.optional}>
            <input type="text" {...register("facebook_url")} className={inputCls} placeholder="https://facebook.com/…" />
          </Field>
          <Field label={t.form.googleMaps} hint={t.form.optional}>
            <input type="text" {...register("google_maps_url")} className={inputCls} placeholder="https://maps.google.com/…" />
          </Field>

          {/* The page address (it was "Identificador del enlace (slug)", first in this box). Rarely changed. */}
          <Field
            label={t.form.slug}
            error={
              errors.slug?.message &&
              serverErrorMessage(errors.slug.message, lang, t.saveFailed, profileCopy)
            }
            hint={t.form.slugHint}
          >
            <div className="flex items-center gap-1 rounded-xl border-2 border-[#FFD9B3] bg-[#FFF7EF] pl-3 focus-within:border-[#FF6F61]">
              {/* i18n-ok: the address prefix, not words */}
              <span className="text-sm text-[#7A6254]">pawpi.info/sitio/</span>
              <input type="text" {...register("slug")} className="w-full bg-transparent py-2.5 pr-3 text-sm text-[#3B241B] outline-none" />
            </div>
          </Field>
        </AdvancedSection>

        <button
          type="submit"
          disabled={update.isPending || !isDirty}
          className="flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold text-white transition-opacity disabled:opacity-60"
          style={{ backgroundColor: COLORS.coral }}
        >
          {update.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Save className="h-4 w-4" />
          )}
          {update.isPending ? t.form.saving : t.form.save}
        </button>
      </form>

      <div className="mt-4">
        <CapabilitiesCard providerId={providerId} />
      </div>

      <div className="mt-4">
        <BookingSettingsCard
          autoConfirm={autoConfirm}
          onToggle={onToggleAutoConfirm}
          pending={bookingSettings.isPending}
        />
      </div>

      <Link
        to="/provider/availability"
        className="mt-4 flex items-center gap-3 rounded-2xl border border-[#FFD9B3] bg-white p-4 text-[#3B241B] hover:bg-[#FFFBF6]"
      >
        <Clock className="h-5 w-5" style={{ color: COLORS.terracotta }} />
        <span className="flex-1">
          <span className="block text-sm font-bold">{t.hoursLink.title}</span>
          <span className="block text-sm text-[#7A6254]">{t.hoursLink.body}</span>
        </span>
        <ChevronRight className="h-5 w-5 text-[#7A6254]" />
      </Link>
    </div>
  );
}

const inputCls =
  "w-full rounded-xl border-2 border-[#FFD9B3] bg-[#FFF7EF] px-3 py-2.5 text-sm text-[#3B241B] outline-none focus:border-[#FF6F61]";

// Status + publish toggle. When published, the public slug + listing path are
// shown (the public profile itself is served by the API and consumed by the
// owner mobile app — no public web page is built here).
function StatusCard({ isPublished, onToggle, pending }) {
  const { t } = useProviderCopy(profileCopy);
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#FFD9B3] bg-white p-6">
      <div>
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-[#7A6254]">{t.status.label}</span>
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold"
            style={
              isPublished
                ? { backgroundColor: "#E5F4EC", color: "#1F7A4D" }
                : { backgroundColor: "#EFEAE6", color: "#7A6254" }
            }
          >
            {isPublished && <Check className="h-3 w-3" />}
            {isPublished ? t.status.published : t.status.draft}
          </span>
        </div>
        {/* It used to print "/providers/public/<slug>": an internal data address, not a page anyone can open. */}
        <p className="mt-2 max-w-xl text-sm text-[#7A6254]">
          {isPublished ? t.status.liveBody : t.status.draftBody}
        </p>
      </div>
      <button
        type="button"
        onClick={onToggle}
        disabled={pending}
        className="flex items-center gap-2 rounded-xl border-2 px-4 py-2.5 text-sm font-bold transition-opacity disabled:opacity-60"
        style={
          isPublished
            ? { borderColor: "#FFD9B3", color: "#7A6254", backgroundColor: "#FFF7EF" }
            : { borderColor: "transparent", color: "#fff", backgroundColor: COLORS.coral }
        }
      >
        {pending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : isPublished ? (
          <EyeOff className="h-4 w-4" />
        ) : (
          <Globe className="h-4 w-4" />
        )}
        {isPublished ? t.status.unpublish : t.status.publish}
      </button>
    </div>
  );
}

// Booking settings — the auto-confirm toggle (0079). Saves instantly on toggle (like publish),
// so there is no Save button here. When ON, new bookings are accepted without a manual step;
// bookings that require upfront payment are still confirmed only after payment clears.
function BookingSettingsCard({ autoConfirm, onToggle, pending }) {
  const { t } = useProviderCopy(profileCopy);
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#FFD9B3] bg-white p-6">
      <div className="max-w-lg">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-[#7A6254]">
            {t.autoConfirm.label}
          </span>
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold"
            style={
              autoConfirm
                ? { backgroundColor: "#E5F4EC", color: "#1F7A4D" }
                : { backgroundColor: "#EFEAE6", color: "#7A6254" }
            }
          >
            {autoConfirm && <Check className="h-3 w-3" />}
            {autoConfirm ? t.autoConfirm.on : t.autoConfirm.off}
          </span>
        </div>
        <p className="mt-2 text-sm text-[#7A6254]">{t.autoConfirm.body}</p>
      </div>
      <button
        type="button"
        onClick={onToggle}
        disabled={pending}
        className="flex items-center gap-2 rounded-xl border-2 px-4 py-2.5 text-sm font-bold transition-opacity disabled:opacity-60"
        style={
          autoConfirm
            ? { borderColor: "#FFD9B3", color: "#7A6254", backgroundColor: "#FFF7EF" }
            : { borderColor: "transparent", color: "#fff", backgroundColor: COLORS.coral }
        }
      >
        {pending && <Loader2 className="h-4 w-4 animate-spin" />}
        {autoConfirm ? t.autoConfirm.turnOff : t.autoConfirm.turnOn}
      </button>
    </div>
  );
}

// Capability editor (ticket 2.1 → Phase 2). A multi-select of what the business
// offers, wired to POST/DELETE .../capabilities (owner|admin). Each toggle invalidates
// the ["providers"] query (see the hooks), so the shell sidebar re-filters its sections
// immediately — this is the "enable path" for a hidden module. Non-admins get a 403
// surfaced as a toast; the per-module server guards remain the real enforcement.
function CapabilitiesCard({ providerId }) {
  const { t, lang } = useProviderCopy(profileCopy);
  const { data: caps, isLoading } = useProviderCapabilities(providerId);
  const add = useAddCapability(providerId);
  const remove = useRemoveCapability(providerId);
  const selected = new Set(caps ?? []);
  const busy = add.isPending || remove.isPending;

  const toggle = (value) => {
    const mutation = selected.has(value) ? remove : add;
    mutation.mutate(value, {
      onError: (err) =>
        toast.error(serverErrorMessage(err, lang, t.offers.failed, profileCopy)),
    });
  };

  return (
    <div className="rounded-2xl border border-[#FFD9B3] bg-white p-5">
      <div className="mb-1 flex items-center gap-2">
        <Layers className="h-4 w-4" style={{ color: COLORS.terracotta }} />
        <span className="text-sm font-semibold text-[#7A6254]">{t.offers.title}</span>
      </div>
      <p className="mb-3 max-w-2xl text-sm text-[#7A6254]">{t.offers.body}</p>
      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-[#7A6254]">
          <Loader2 className="h-4 w-4 animate-spin" style={{ color: COLORS.coral }} />
          {t.offers.loading}
        </div>
      ) : (
        // Grouped under clear parent sections (ticket 2.89) so the list is easy to scan —
        // labels + grouping only, every underlying capability key unchanged.
        // Groups side by side (they were stacked one per row, which made a very tall card).
        <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
          {groupedCapabilityOptions().map(({ section, options }) => (
            <div key={section}>
              <p className="mb-1.5 text-xs font-bold text-[#7A6254]">
                {sectionName(section, lang)}
              </p>
              <div className="flex flex-wrap gap-2">
                {options.map(({ value }) => {
                  const on = selected.has(value);
                  const pendingThis =
                    (add.isPending && add.variables === value) ||
                    (remove.isPending && remove.variables === value);
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggle(value)}
                      disabled={busy}
                      className="flex items-center gap-1 rounded-full border px-3 py-1 text-sm font-semibold transition-opacity disabled:opacity-60"
                      style={
                        on
                          ? {
                              borderColor: "transparent",
                              color: "#fff",
                              backgroundColor: COLORS.coral,
                            }
                          : {
                              borderColor: "#FFD9B3",
                              color: "#7A6254",
                              backgroundColor: "#FFF7EF",
                            }
                      }
                    >
                      {pendingThis ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : on ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : null}
                      {capabilityName(value, lang)}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Field({ label, error, hint, required, children }) {
  return (
    <div>
      <label className="mb-1 flex items-center gap-2 text-sm font-semibold text-[#3B241B]">
        {label}
        {required && <span style={{ color: COLORS.coral }}>*</span>}
        {hint && (
          <span className="text-xs font-normal text-[#B8A99D]">{hint}</span>
        )}
      </label>
      {children}
      {error && (
        <p className="mt-1 text-xs font-semibold text-[#B23B30]">{error}</p>
      )}
    </div>
  );
}
