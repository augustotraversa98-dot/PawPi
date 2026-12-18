import { useId, useState } from "react";
import { Link, useNavigate } from "react-router";
import { AlertTriangle, ArrowLeft, CalendarDays, ChevronRight, Loader2, Lock, Plus, Stethoscope, Syringe } from "lucide-react";
import { toast } from "sonner";
import { labelFor, optionsFor } from "@/lib/medical/taxonomy";
import {
  useAddHistory,
  useAskToLink,
  useCancelLinkRequest,
  useClinicPatient,
  useMergePatients,
  useOriginalEntry,
  useRemoveEntry,
  useRemovePatient,
  useSaveEntry,
  useSavePatient,
} from "../hooks/useClinicRecords";
import patientCopy from "../i18n/clinicPatient";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDate, formatDateTime, formatNumber, PANEL_TIME_ZONE } from "../i18n/lib/format";
import { COLORS } from "../lib/colors";
import { CARD, FIELD, LINK, PRIMARY, QUIET } from "../lib/panelStyles";
import CarePlansCard from "./CarePlansCard";
import { Missing } from "./ClinicDialog";
import { FindClient, FindPatient } from "./Find";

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
      </div>
      <button type="button" className={`${QUIET} self-start`} aria-label={`${t.edit.button} ${title}`} onClick={onEdit}>
        {t.edit.button}
      </button>
    </li>
  );
}

/** What changed in a form, against what it was opened with. An emptied field is sent as null. */
const changesOf = (form, before) =>
  Object.fromEntries(
    [...new FormData(form)]
      .map(([name, value]) => [name, value.trim()])
      .filter(([name, value]) => value !== String(before[name] ?? "").trim())
      .map(([name, value]) => [name, value === "" ? null : value]),
  );

// What an imported entry said in the clinic's file, and the two things that are not a correction of its words: it is
// another pet's, or it should not be here.
function EntryActions({ entry, providerId, patientId, petName, inApp, onClose, t }) {
  const e = t.edit;
  const original = useOriginalEntry(providerId, patientId, entry).data;
  const move = useSaveEntry(providerId, patientId);
  const remove = useRemoveEntry(providerId, patientId);
  const [finding, setFinding] = useState(false);
  const which = { entry: entry.entry, id: entry.id };
  const said = (words) => ({
    onSuccess: () => {
      toast.success(words);
      onClose();
    },
    onError: () => toast.error(e.failed),
  });
  return (
    <div className="mt-4 border-t border-[#FFD9B3] pt-3 text-sm text-[#3B241B]">
      {inApp ? <p className="mb-2">{e.ownerCopy}</p> : null}
      {original ? (
        <details className="mb-2">
          <summary className="cursor-pointer font-semibold">{fill(e.original, { file: original.filename, row: original.row })}</summary>
          <dl className="mt-2 rounded-xl bg-white p-3">
            {Object.entries(original.raw)
              .filter(([, value]) => value !== null && value !== "")
              .map(([header, value]) => (
                <div key={header} className="whitespace-pre-wrap break-words">
                  <dt className="inline font-semibold text-[#7A6254]">{header}: </dt>
                  <dd className="inline">{String(value)}</dd>
                </div>
              ))}
          </dl>
        </details>
      ) : null}
      {finding ? (
        <>
          <FindPatient
            providerId={providerId}
            label={e.moveTo}
            first={petName}
            not={Number(patientId)}
            onClose={() => setFinding(false)}
            onPick={(one) => move.mutate({ ...which, patient_id: one.id }, said(fill(e.moved, { pet: one.label })))}
          />
          <button type="button" className={`${LINK} mt-2`} disabled={move.isPending} onClick={() => move.mutate({ ...which, new_patient: true }, said(e.movedNew))}>
            {e.newPet}
          </button>
        </>
      ) : (
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <button type="button" className={LINK} onClick={() => setFinding(true)}>
            {e.move}
          </button>
          <button
            type="button"
            className={LINK}
            disabled={remove.isPending}
            onClick={() => window.confirm(e.removeSure) && remove.mutate(which, said(e.removed))}
          >
            {e.remove}
          </button>
        </div>
      )}
    </div>
  );
}

// Adding a visit or a dose, or correcting one (`before`). Both go through the same route; only the fields differ.
function EntryForm({ entry, before, providerId, patientId, petName, inApp, onClose, t }) {
  const add = useAddHistory(providerId, patientId);
  const change = useSaveEntry(providerId, patientId);
  const save = before ? change : add;
  const visit = entry === "visit";
  const id = useId();
  const onSubmit = (event) => {
    event.preventDefault();
    const values = before ? changesOf(event.currentTarget, before) : Object.fromEntries(new FormData(event.currentTarget));
    if (before && Object.keys(values).length === 0) return onClose();
    save.mutate(
      { entry, ...(before ? { id: before.id } : {}), ...values },
      {
        onSuccess: () => {
          toast.success(before ? t.edit.saved : t.form.saved);
          onClose();
        },
        onError: () => toast.error(t.form.failed),
      },
    );
  };
  // An imported entry can have gone without a date, and a dose can have been due long ago: correcting it is not refused.
  const strict = !before;
  const input = (name, { defaultValue, ...props } = {}) => (
    <label className="block text-sm font-semibold text-[#3B241B]" htmlFor={`${id}-${name}`}>
      {t.fields[name]}
      <input id={`${id}-${name}`} name={name} className={FIELD} defaultValue={before ? before[name] ?? "" : defaultValue} {...props} />
    </label>
  );
  const area = (name, hint) => (
    <label className="block text-sm font-semibold text-[#3B241B] md:col-span-2" htmlFor={`${id}-${name}`}>
      {t.fields[name]}
      {hint ? <span className="ml-1 font-normal text-[#7A6254]">{hint}</span> : null}
      <textarea id={`${id}-${name}`} name={name} rows={2} defaultValue={before?.[name] ?? ""} className={FIELD} />
    </label>
  );
  return (
    <form onSubmit={onSubmit} aria-label={before ? t.edit.button : visit ? t.addVisit : t.addTreatment} className="border-b border-[#FFD9B3] bg-[#FFFBF6] p-5">
      <div className="grid gap-3 md:grid-cols-2">
        {visit ? (
          <>
            {input("visit_date", { type: "date", required: true, defaultValue: today(), max: today() })}
            {input("reason", { required: strict, autoFocus: true, maxLength: 200 })}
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
              <select id={`${id}-kind`} name="kind" defaultValue={before?.kind} className={FIELD}>
                {KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {t.kinds[kind]}
                  </option>
                ))}
              </select>
            </label>
            {input("name", { required: true, autoFocus: true, maxLength: 120 })}
            {input("given_on", { type: "date", required: strict, defaultValue: today(), max: today() })}
            {input("next_due_on", { type: "date", min: strict ? today() : undefined })}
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
        <button type="submit" className={PRIMARY} disabled={save.isPending}>
          {save.isPending ? t.form.saving : t.form.save}
        </button>
      </div>
      {before ? (
        <EntryActions entry={before} providerId={providerId} patientId={patientId} petName={petName} inApp={inApp} onClose={onClose} t={t} />
      ) : null}
    </form>
  );
}

const YES_NO = { true: "yes", false: "no" }; // i18n-ok: stored values and keys of the copy

// The pet's own details, and whose it is.
function PatientForm({ p, providerId, onClose, t, lang }) {
  const save = useSavePatient(providerId, p.id);
  const [owner, setOwner] = useState(null);
  const [finding, setFinding] = useState(false);
  const id = useId();
  const onSubmit = (event) => {
    event.preventDefault();
    const values = { ...changesOf(event.currentTarget, p), ...(owner ? { client_id: owner.id } : {}) };
    if (Object.keys(values).length === 0) return onClose();
    save.mutate(values, {
      onSuccess: () => {
        toast.success(t.edit.saved);
        onClose();
      },
      onError: () => toast.error(t.form.failed),
    });
  };
  const label = (name, words, control) => (
    <label key={name} className="block text-sm font-semibold text-[#3B241B]" htmlFor={`${id}-${name}`}>
      {words}
      {control}
    </label>
  );
  const input = (name, words, props) =>
    label(name, words, <input id={`${id}-${name}`} name={name} defaultValue={p[name] ?? ""} className={FIELD} {...props} />);
  const select = (name, words, options) =>
    label(
      name,
      words,
      <select id={`${id}-${name}`} name={name} defaultValue={String(p[name] ?? "")} className={FIELD}>
        <option value="">{t.edit.unknown}</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>,
    );
  return (
    <form onSubmit={onSubmit} aria-label={t.details} className="space-y-3">
      {input("name", t.facts.name, { required: true, maxLength: 120, autoFocus: true })}
      {select("species_key", t.facts.species, optionsFor("species", lang).map(({ key, label: text }) => [key, text]))}
      {input("breed", t.facts.breed, { maxLength: 120 })}
      {select("sex", t.facts.sex, Object.entries(t.sexes))}
      {input("birth_date", t.facts.birth, { type: "date", max: today() })}
      {input("weight_kg", t.fields.weight_kg, { inputMode: "decimal", maxLength: 8 })}
      {select("neutered", t.facts.neutered, Object.entries(YES_NO).map(([value, key]) => [value, t[key]]))}
      {input("colour", t.facts.colour, { maxLength: 80 })}
      {input("microchip_id", t.facts.microchip, { maxLength: 40 })}
      {input("deceased_on", t.facts.deceased, { type: "date", max: today() })}
      {p.pet_id ? null : finding ? (
        <FindClient
          providerId={providerId}
          label={t.owner}
          onClose={() => setFinding(false)}
          onPick={(one) => {
            setOwner(one);
            setFinding(false);
          }}
        />
      ) : (
        <p className="text-sm text-[#3B241B]">
          <span className="font-semibold">{t.owner}: </span>
          {owner?.name ?? p.client_name ?? t.noOwner}{" "}
          <button type="button" className={LINK} onClick={() => setFinding(true)}>
            {t.edit.changeOwner}
          </button>
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className={QUIET} onClick={onClose}>
          {t.form.cancel}
        </button>
        <button type="submit" className={PRIMARY} disabled={save.isPending}>
          {save.isPending ? t.form.saving : t.form.save}
        </button>
      </div>
    </form>
  );
}

// A pet entered twice is joined with the other one; one that should not be here is taken out of the list.
/**
 * The PawPi side of this patient: the account it is linked to, or the one button that asks the family to link it
 * (0222). The clinic can never link a pet by itself, so asking is all there is, and we never ask twice.
 */
function LinkToPawPi({ p, link, providerId, t }) {
  const c = t.link;
  const ask = useAskToLink(providerId, p.id);
  const cancel = useCancelLinkRequest(providerId, p.id);
  const status = link?.request?.status ?? null;
  const REASONS = { clinic_link_no_account: c.noAccount, clinic_link_no_email: c.noEmail, clinic_link_declined_before: c.declinedBefore };

  if (link?.pet) {
    return (
      <section className={`${CARD} p-4`}>
        <h2 className="mb-2 font-bold text-[#3B241B]">{c.title}</h2>
        <p className="text-sm text-[#3B241B]">{fill(c.pet, { pet: link.pet.name })}</p>
        {link.pet.owner_name ? (
          <p className="text-sm text-[#7A6254]">{fill(c.of, { owner: link.pet.owner_name })}</p>
        ) : null}
      </section>
    );
  }
  if (p.deceased_on || !p.client_email) return null;
  return (
    <section className={`${CARD} p-4`}>
      <h2 className="mb-2 font-bold text-[#3B241B]">{c.title}</h2>
      {status === "pending" ? (
        <>
          <p className="text-sm text-[#7A6254]">{c.asked}</p>
          <button
            type="button"
            className={`${LINK} mt-2`}
            disabled={cancel.isPending}
            onClick={() =>
              cancel.mutate(undefined, {
                onSuccess: () => toast.success(c.cancelled),
                onError: () => toast.error(c.failed),
              })
            }
          >
            {c.cancel}
          </button>
        </>
      ) : status === "declined" ? (
        <p className="text-sm text-[#7A6254]">{c.declinedBefore}</p>
      ) : (
        <button
          type="button"
          className={PRIMARY}
          disabled={ask.isPending}
          onClick={() =>
            ask.mutate(undefined, {
              onSuccess: () => toast.success(c.asked),
              onError: (error) => toast.error(REASONS[error.code] ?? c.failed),
            })
          }
        >
          {ask.isPending ? c.asking : c.ask}
        </button>
      )}
    </section>
  );
}

function PatientActions({ p, providerId, t }) {
  const e = t.edit;
  const navigate = useNavigate();
  const [finding, setFinding] = useState(false);
  const merge = useMergePatients(providerId, p.id);
  const remove = useRemovePatient(providerId, p.id);
  const onMerge = (one) => {
    if (!window.confirm(fill(e.mergeSure, { pet: one.label }))) return;
    merge.mutate(one.id, {
      onSuccess: ({ patient_id: id }) => {
        toast.success(e.merged);
        setFinding(false);
        navigate(`/provider/patients/${id}`);
      },
      onError: (error) => toast.error(error.code === "both_in_pawpi" ? e.bothInApp : e.failed),
    });
  };
  const onRemove = () => {
    if (!window.confirm(fill(e.removePetSure, { pet: p.name }))) return;
    remove.mutate(undefined, {
      onSuccess: () => {
        toast.success(e.removed);
        navigate("/provider/clinical");
      },
      onError: () => toast.error(e.failed),
    });
  };
  if (finding) {
    return <FindPatient providerId={providerId} label={e.mergeWith} first={p.name} not={p.id} onPick={onMerge} onClose={() => setFinding(false)} />;
  }
  return (
    <div className="mt-4 flex flex-col items-start gap-2 border-t border-[#FFF1E2] pt-3 text-sm">
      <button type="button" className={LINK} disabled={merge.isPending} onClick={() => setFinding(true)}>
        {e.merge}
      </button>
      {p.pet_id ? null : (
        <button type="button" className={LINK} disabled={remove.isPending} onClick={onRemove}>
          {e.removePet}
        </button>
      )}
    </div>
  );
}

export default function ClinicPatient({ providerId, patientId }) {
  const { t, lang } = useProviderCopy(patientCopy);
  const { data, isLoading, error, refetch } = useClinicPatient(providerId, patientId);
  const [filter, setFilter] = useState("all");
  const [adding, setAdding] = useState(null); // visit | treatment
  const [editing, setEditing] = useState(null); // an entry of the history, or "patient"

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

  const { patient: p, visits, treatments, alerts, appointments, link } = data;
  const history = [
    ...visits.map((v) => ({ ...v, entry: "visit", day: v.visit_date })),
    ...treatments.map((x) => ({ ...x, entry: "treatment", day: x.given_on })),
  ].sort((a, b) => String(b.day ?? "").localeCompare(String(a.day ?? "")));
  const counts = { all: history.length };
  for (const entry of history) counts[filterOf(entry)] = (counts[filterOf(entry)] ?? 0) + 1;
  const visible = history.filter((entry) => filter === "all" || filterOf(entry) === filter);
  // The same four the list marks with "!".
  const missing = p.deceased_on ? [] : [
    !p.client_name && t.owner,
    !p.species_key && t.facts.species,
    (!p.sex || p.sex === "unknown") && t.facts.sex,
    !p.birth_date && t.facts.birth,
  ].filter(Boolean).map((what) => what.toLowerCase());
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
        <div className="order-2 space-y-4 lg:order-1">
          <section className={`${CARD} overflow-hidden`}>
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
              <EntryForm key={adding} entry={adding} providerId={providerId} patientId={patientId} onClose={() => setAdding(null)} t={t} />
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
                {visible.map((entry) => {
                  const key = `${entry.entry}-${entry.id}`;
                  return editing === key ? (
                    <li key={key}>
                      <EntryForm
                        entry={entry.entry}
                        before={entry}
                        providerId={providerId}
                        patientId={patientId}
                        petName={p.name}
                        inApp={Boolean(p.pet_id)}
                        onClose={() => setEditing(null)}
                        t={t}
                      />
                    </li>
                  ) : (
                    <Entry key={key} entry={entry} onEdit={() => setEditing(key)} t={t} lang={lang} />
                  );
                })}
              </ul>
            )}
          </section>
          {/* Not in PawPi yet: reminders wait on this record until the owner joins (0225). */}
          {p.pet_id || p.deceased_on ? null : (
            <CarePlansCard providerId={providerId} patientId={patientId} inviteQuery={p.client_name ?? ""} />
          )}
        </div>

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
            {p.client_name && !p.pet_id && !p.deceased_on && link?.request?.status !== "pending" ? (
              <Link
                to={`/provider/clients?${new URLSearchParams({ q: p.client_name })}`}
                className="mt-3 inline-block text-sm font-semibold text-[#B75D32] underline"
              >
                {t.invite}
              </Link>
            ) : null}
          </section>
          <LinkToPawPi p={p} link={link} providerId={providerId} t={t} />
          <section className={`${CARD} p-4`}>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-bold text-[#3B241B]">{t.details}</h2>
              {editing === "patient" ? null : (
                <button type="button" className={QUIET} aria-label={`${t.edit.button} ${p.name}`} onClick={() => setEditing("patient")}>
                  {t.edit.button}
                </button>
              )}
            </div>
            {editing === "patient" ? (
              <PatientForm p={p} providerId={providerId} onClose={() => setEditing(null)} t={t} lang={lang} />
            ) : (
              <>
                {missing.length > 0 ? (
                  <div className="mb-3">
                    <Missing>{fill(t.missing, { what: missing.join(", ") })}</Missing>
                  </div>
                ) : null}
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
                <PatientActions p={p} providerId={providerId} t={t} />
              </>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
