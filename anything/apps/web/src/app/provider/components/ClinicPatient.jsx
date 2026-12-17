import { useId, useState } from "react";
import { Link } from "react-router";
import { AlertTriangle, ArrowLeft, CalendarDays, ChevronRight, Loader2, Lock, Plus, Stethoscope, Syringe } from "lucide-react";
import { toast } from "sonner";
import { labelFor } from "@/lib/medical/taxonomy";
import { useAddHistory, useClinicPatient, useEditHistory } from "../hooks/useClinicRecords";
import patientCopy from "../i18n/clinicPatient";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDate, formatDateTime, formatNumber, PANEL_TIME_ZONE } from "../i18n/lib/format";
import { COLORS } from "../lib/colors";

const CARD = "rounded-2xl border border-[#FFD9B3] bg-white";
const FIELD = "mt-1 w-full rounded-xl border border-[#FFD9B3] bg-white px-3 py-2.5 text-base font-normal text-[#3B241B]";
const PRIMARY =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-[#FF6F61] px-4 py-2.5 text-sm font-bold text-[#3B241B] disabled:opacity-50";
const QUIET = "rounded-xl px-3 py-2 text-sm font-semibold text-[#7A6254] underline disabled:opacity-50";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: PANEL_TIME_ZONE }).format(new Date()); // i18n-ok: ISO date
const KINDS = ["vaccine", "deworming", "medication", "other"]; // i18n-ok: stored values
const FILTERS = ["all", "visits", "vaccines", "treatments"]; // i18n-ok: keys of the copy

const filterOf = (entry) => (entry.entry === "visit" ? "visits" : entry.kind === "vaccine" ? "vaccines" : "treatments");

// What only the clinic reads, set apart from what the owner gets when they join.
function Private({ text, t }) {
  if (!text) return null;
  return (
    <p className="mt-2 whitespace-pre-wrap rounded-xl bg-[#EFEAE6] px-3 py-2 text-sm text-[#3B241B]">
      <span className="flex items-center gap-1 text-xs font-bold text-[#7A6254]">
        <Lock className="h-3 w-3" />
        {t.private}
      </span>
      {text}
    </p>
  );
}

function Fact({ label, value }) {
  if (!value) return null;
  return (
    <div>
      <dt className="text-xs font-semibold text-[#7A6254]">{label}</dt>
      <dd className="break-words text-sm text-[#3B241B]">{value}</dd>
    </div>
  );
}

// One visit, or one vaccine / treatment, in the timeline.
function Entry({ entry, onEdit, t, lang }) {
  const visit = entry.entry === "visit";
  const Icon = visit ? Stethoscope : Syringe;
  const title = visit ? entry.reason || t.kinds.visit : entry.name;
  const details = visit
    ? ["diagnosis", "exam", "plan", "notes"].map((field) => [t.fields[field], entry[field]]) // i18n-ok: columns
    : [[t.fields.lot, entry.lot], [t.fields.notes, entry.notes]];
  return (
    <li className="flex gap-3 px-5 py-4">
      <span
        className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full"
        style={{ backgroundColor: visit ? COLORS.peach : "#E7F4EC" }}
      >
        <Icon className="h-4 w-4" style={{ color: visit ? COLORS.terracotta : "#1F7A4D" }} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-[#7A6254]">
          {[
            entry.day ? formatDate(entry.day, lang) : t.noDate,
            t.kinds[visit ? "visit" : entry.kind],
            entry.vet_name,
            visit && entry.weight_kg ? `${formatNumber(entry.weight_kg, lang)} kg` : null, // i18n-ok: unit
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <p className="break-words font-semibold text-[#3B241B]">{title}</p>
        {details.map(([label, value]) =>
          value ? (
            <p key={label} className="mt-1 whitespace-pre-wrap break-words text-sm text-[#3B241B]">
              <span className="font-semibold text-[#7A6254]">{label}: </span>
              {value}
            </p>
          ) : null,
        )}
        {entry.next_due_on ? (
          <p className="mt-1 text-sm font-semibold text-[#B75D32]">{fill(t.nextDue, { date: formatDate(entry.next_due_on, lang) })}</p>
        ) : null}
        <Private text={entry.internal_notes} t={t} />
        {/* A row that came from a file is a row like any other: a vet who spots a mistake in it fixes it here. */}
        <button type="button" className={`${QUIET} -ml-3 mt-1`} onClick={() => onEdit(entry)}>
          {t.edit}
        </button>
      </div>
    </li>
  );
}

// Adding a visit or a dose, or correcting one that is already there. Both kinds, and both jobs, go through the same
// route and the same fields: `existing` is what the row says now, and only what the vet changes is sent.
function AddForm({ entry, existing, providerId, patientId, onClose, t }) {
  const add = useAddHistory(providerId, patientId);
  const change = useEditHistory(providerId, patientId);
  const saving = existing ? change : add;
  const visit = entry === "visit";
  const id = useId();
  const onSubmit = (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    saving.mutate(
      existing ? { entry, id: existing.id, ...values } : { entry, ...values },
      {
        onSuccess: () => {
          toast.success(existing ? t.form.changed : t.form.saved);
          onClose();
        },
        onError: () => toast.error(t.form.failed),
      },
    );
  };
  // What the row says now. A date arrives as "2024-03-20"; an empty field is an empty field, not the word "null".
  const was = (name) => {
    const value = existing?.[name];
    return value === null || value === undefined ? "" : String(value).slice(0, name.endsWith("_on") || name.endsWith("_date") ? 10 : undefined);
  };
  const input = (name, props = {}) => (
    <label className="block text-sm font-semibold text-[#3B241B]" htmlFor={`${id}-${name}`}>
      {t.fields[name]}
      <input id={`${id}-${name}`} name={name} className={FIELD} {...props} {...(existing ? { defaultValue: was(name) } : {})} />
    </label>
  );
  const area = (name, hint) => (
    <label className="block text-sm font-semibold text-[#3B241B] md:col-span-2" htmlFor={`${id}-${name}`}>
      {t.fields[name]}
      {hint ? <span className="ml-1 font-normal text-[#7A6254]">{hint}</span> : null}
      <textarea id={`${id}-${name}`} name={name} rows={2} className={FIELD} defaultValue={was(name)} />
    </label>
  );
  return (
    <form
      onSubmit={onSubmit}
      aria-label={existing ? t.editEntry : visit ? t.addVisit : t.addTreatment}
      className="border-b border-[#FFD9B3] bg-[#FFFBF6] p-5"
    >
      <div className="grid gap-3 md:grid-cols-2">
        {visit ? (
          <>
            {input("visit_date", { type: "date", required: true, defaultValue: today(), max: today() })}
            {input("reason", { required: true, autoFocus: true, maxLength: 200 })}
            {input("vet_name", { maxLength: 120 })}
            {input("weight_kg", { inputMode: "decimal", maxLength: 8 })}
            {area("diagnosis")}
            {area("exam")}
            {area("plan")}
          </>
        ) : (
          <>
            <label className="block text-sm font-semibold text-[#3B241B]" htmlFor={`${id}-kind`}>
              {t.fields.kind}
              <select id={`${id}-kind`} name="kind" className={FIELD} defaultValue={existing?.kind}>
                {KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {t.kinds[kind]}
                  </option>
                ))}
              </select>
            </label>
            {input("name", { required: true, autoFocus: true, maxLength: 120 })}
            {input("given_on", { type: "date", required: true, defaultValue: today(), max: today() })}
            {input("next_due_on", { type: "date", min: today() })}
            {input("lot", { maxLength: 60 })}
          </>
        )}
        {area("notes")}
        {area("internal_notes", t.form.privateHint)}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className={QUIET} onClick={onClose}>
          {t.form.cancel}
        </button>
        <button type="submit" className={PRIMARY} disabled={saving.isPending}>
          {saving.isPending ? t.form.saving : t.form.save}
        </button>
      </div>
    </form>
  );
}

export default function ClinicPatient({ providerId, patientId }) {
  const { t, lang } = useProviderCopy(patientCopy);
  const { data, isLoading, error, refetch } = useClinicPatient(providerId, patientId);
  const [filter, setFilter] = useState("all");
  const [adding, setAdding] = useState(null); // visit | treatment
  const [editing, setEditing] = useState(null); // the row being corrected

  const back = (
    <Link to="/provider/clinical" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[#7A6254]">
      <ArrowLeft className="h-4 w-4" />
      {t.back}
    </Link>
  );
  if (!data) {
    return (
      <div className="px-4 py-5 md:px-8 md:py-7">
        {back}
        <div className={`${CARD} px-6 py-16 text-center text-[#3B241B]`}>
          {isLoading ? (
            <Loader2 role="status" aria-label={t.loading} className="mx-auto h-5 w-5 animate-spin" style={{ color: COLORS.coral }} />
          ) : error?.status === 404 ? (
            t.notFound
          ) : (
            <>
              <strong>{t.loadError}</strong>
              <button type="button" className={QUIET} onClick={() => refetch()}>
                {t.tryAgain}
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  const { patient: p, visits, treatments, alerts, appointments } = data;
  const history = [
    ...visits.map((v) => ({ ...v, entry: "visit", day: v.visit_date })),
    ...treatments.map((x) => ({ ...x, entry: "treatment", day: x.given_on })),
  ].sort((a, b) => String(b.day ?? "").localeCompare(String(a.day ?? "")));
  const counts = { all: history.length };
  for (const entry of history) counts[filterOf(entry)] = (counts[filterOf(entry)] ?? 0) + 1;
  const visible = history.filter((entry) => filter === "all" || filterOf(entry) === filter);
  const alertsOf = (kind) => alerts.filter((a) => a.kind === kind).map((a) => a.name).join(", ");

  return (
    <div className="px-4 py-5 md:px-8 md:py-7">
      {back}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#3B241B]">{p.name}</h1>
          <p className="text-sm text-[#7A6254]">
            {[p.species_key ? labelFor("species", p.species_key, lang) : p.species, p.breed, t.sexes[p.sex]].filter(Boolean).join(" · ")}
          </p>
        </div>
        {p.pet_id ? (
          <Link
            to={`/provider/pets/${p.pet_id}/record?${new URLSearchParams({ petName: p.name, from: "clinical" })}`}
            className="inline-flex items-center gap-1 rounded-xl border-2 border-[#FFD9B3] bg-white px-4 py-2.5 text-sm font-bold text-[#B75D32]"
          >
            {t.sharedRecord}
            <ChevronRight className="h-4 w-4" />
          </Link>
        ) : null}
      </div>

      {p.deceased_on ? (
        <p className="mb-4 rounded-2xl bg-[#EFEAE6] px-4 py-3 text-sm font-semibold text-[#3B241B]">
          {p.deceased_note ? fill(t.deceasedNote, { note: p.deceased_note }) : fill(t.deceased, { date: formatDate(p.deceased_on, lang) })}
        </p>
      ) : null}
      {alerts.length > 0 ? (
        <div className="mb-4 flex gap-3 rounded-2xl border-2 border-[#F3C9C4] bg-[#FBE6E4] px-4 py-3 text-sm text-[#3B241B]">
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0 text-[#B23B30]" />
          <div>
            {alertsOf("allergy") ? <p><strong>{t.allergies}: </strong>{alertsOf("allergy")}</p> : null}
            {alertsOf("condition") ? <p><strong>{t.conditions}: </strong>{alertsOf("condition")}</p> : null}
          </div>
        </div>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-[1fr_320px]">
        <section className={`${CARD} order-2 overflow-hidden lg:order-1`}>
          <div className="flex flex-wrap items-center gap-2 border-b border-[#FFF1E2] p-4">
            <h2 className="mr-auto text-lg font-bold text-[#3B241B]">{t.history}</h2>
            <button type="button" className={PRIMARY} onClick={() => setAdding("visit")}>
              <Plus className="h-4 w-4" />
              {t.addVisit}
            </button>
            <button type="button" className={PRIMARY} onClick={() => setAdding("treatment")}>
              <Plus className="h-4 w-4" />
              {t.addTreatment}
            </button>
          </div>
          {adding ? (
            <AddForm key={adding} entry={adding} providerId={providerId} patientId={patientId} onClose={() => setAdding(null)} t={t} />
          ) : null}
          <div className="flex flex-wrap gap-2 px-4 pt-3">
            {FILTERS.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
                  filter === key ? "bg-[#3B241B] text-[#FFF7EF]" : "bg-[#FFF1E2] text-[#7A6254]"
                }`}
              >
                {`${t.filters[key]} (${counts[key] ?? 0})`}
              </button>
            ))}
          </div>
          {visible.length === 0 ? (
            <p className="px-6 py-12 text-center text-sm text-[#7A6254]">{t.empty}</p>
          ) : (
            <ul className="divide-y divide-[#FFF1E2]">
              {visible.map((entry) =>
                editing && editing.entry === entry.entry && editing.id === entry.id ? (
                  <AddForm
                    key={`edit-${entry.entry}-${entry.id}`}
                    entry={entry.entry}
                    existing={entry}
                    providerId={providerId}
                    patientId={patientId}
                    onClose={() => setEditing(null)}
                    t={t}
                  />
                ) : (
                  <Entry key={`${entry.entry}-${entry.id}`} entry={entry} onEdit={setEditing} t={t} lang={lang} />
                ),
              )}
            </ul>
          )}
        </section>

        <aside className="order-1 space-y-4 lg:order-2">
          {appointments.length > 0 ? (
            <section className={`${CARD} p-4`}>
              <h2 className="mb-2 flex items-center gap-2 font-bold text-[#3B241B]">
                <CalendarDays className="h-4 w-4" />
                {t.upcoming}
              </h2>
              <ul className="space-y-2 text-sm text-[#3B241B]">
                {appointments.map((a) => (
                  <li key={a.id}>
                    <span className="font-semibold">
                      {a.starts_at
                        ? formatDateTime(a.starts_at, lang, { timeZone: PANEL_TIME_ZONE })
                        : `${formatDate(a.appointment_date, lang)} · ${t.noTime}`}
                    </span>
                    {a.service ? ` · ${a.service}` : ""}
                    {a.in_calendar ? (
                      <Link to={`/provider/calendar?at=${encodeURIComponent(a.starts_at)}`} className="ml-2 font-semibold text-[#B75D32] underline">
                        {t.openCalendar}
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <section className={`${CARD} p-4`}>
            <h2 className="mb-2 font-bold text-[#3B241B]">{t.owner}</h2>
            {p.client_name ? (
              <dl className="space-y-2">
                <Fact label={t.facts.name} value={p.client_name} />
                <Fact label={t.facts.phone} value={p.client_phone} />
                <Fact label={t.facts.email} value={p.client_email} />
              </dl>
            ) : (
              <p className="text-sm text-[#7A6254]">{t.noOwner}</p>
            )}
            {p.client_name && !p.pet_id && !p.deceased_on ? (
              <Link
                to={`/provider/clients?${new URLSearchParams({ q: p.client_name })}`}
                className="mt-3 inline-block text-sm font-semibold text-[#B75D32] underline"
              >
                {t.invite}
              </Link>
            ) : null}
          </section>
          <section className={`${CARD} p-4`}>
            <h2 className="mb-2 font-bold text-[#3B241B]">{t.details}</h2>
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-1">
              <Fact label={t.facts.birth} value={p.birth_date && formatDate(p.birth_date, lang)} />
              <Fact label={t.facts.weight} value={p.weight_kg && `${formatNumber(p.weight_kg, lang)} kg`} />
              <Fact label={t.facts.neutered} value={p.neutered === null ? null : p.neutered ? t.yes : t.no} />
              <Fact label={t.facts.colour} value={p.colour} />
              <Fact label={t.facts.microchip} value={p.microchip_id} />
              <Fact label={t.facts.number} value={p.external_ref} />
              <Fact label={t.fields.notes} value={p.notes} />
            </dl>
            <Private text={p.internal_notes} t={t} />
          </section>
        </aside>
      </div>
    </div>
  );
}
