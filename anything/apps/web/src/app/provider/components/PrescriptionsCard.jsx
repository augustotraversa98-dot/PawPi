import { useEffect, useState } from "react";
import { FileSignature, Loader2, Send, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { COLORS } from "../lib/colors";
import rxCopy from "../i18n/prescriptions";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDate } from "../i18n/lib/format";
import {
  useCancelPrescription,
  useIssuePrescription,
  useSendToRegistry,
  useVetPrescriptions,
} from "../hooks/useVetPrescriptions";
import { OWNER_DOC_TYPES, RVE_TYPES, missingForRegistry, parseRveInput } from "../../../lib/vetRx/rve";

// A pet's clinical record: the vet issues a prescription carrying what SENASA's electronic veterinary prescription
// (RVE, Res. SENASA 654/2026) asks for, and, once the SIGTRAZAVET integration is switched on (SIGTRAZAVET_MODE),
// sends it to SENASA with one tap and shows the code SENASA returns (0209, docs/sigtrazavet-readiness.md).
// Prescriptions are append-only (0053): a wrong one is cancelled and issued again. Only vets see this card: the
// list call answers 403 for any other business, and the card then draws nothing.

const input =
  "w-full rounded-xl border-2 border-[#FFD9B3] bg-white px-3 py-2 text-sm text-[#3B241B] outline-none focus:border-[#FF6F61]";
const label = "mb-1 block text-xs font-semibold text-[#7A6254]";
const legend = "mb-2 mt-1 text-xs font-bold uppercase tracking-wide text-[#7A6254] sm:col-span-2";
const STATUS_COLORS = { active: "#1F7A4D", completed: "#7A6254", cancelled: "#B23B30" };
const REGISTRY_COLORS = {
  accepted: "#1F7A4D",
  rejected: "#B23B30",
  error: "#B23B30",
  cancelled: "#7A6254",
};

const PRESCRIBER_KEYS = ["prescriber_license_number", "prescriber_license_jurisdiction", "prescriber_cuit"];

export const emptyRx = (defaults = null) => ({
  rve_type: "companion",
  drug_name: "",
  active_ingredient: "",
  product_presentation: "",
  strength: "",
  product_senasa_reg: "",
  product_gtin: "",
  product_lot: "",
  quantity: "",
  dose: "",
  frequency: "",
  duration: "",
  route: "",
  diagnosis: "",
  instructions: "",
  owner_doc_type: "dni",
  owner_doc_number: "",
  prescriber_license_number: defaults?.prescriber_license_number ?? "",
  prescriber_license_jurisdiction: defaults?.prescriber_license_jurisdiction ?? "",
  prescriber_cuit: defaults?.prescriber_cuit ?? "",
  renspa: "",
  animal_count: "",
  withdrawal_period: "",
});

/** The request body for a form: empty strings dropped (the server stores null). Exported for tests. */
export function bodyFromForm(form) {
  const body = {};
  for (const [k, v] of Object.entries(form)) {
    const s = typeof v === "string" ? v.trim() : v;
    if (s !== "" && s != null) body[k] = s;
  }
  if (!body.owner_doc_number) delete body.owner_doc_type;
  if (body.rve_type === "companion") {
    delete body.renspa;
    delete body.animal_count;
    delete body.withdrawal_period;
  }
  return body;
}

function Input({ id, text, wide, ...props }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <label htmlFor={id} className={label}>{text}</label>
      <input id={id} type="text" className={input} {...props} />
    </div>
  );
}

export default function PrescriptionsCard({ providerId, petId }) {
  const { t, lang } = useProviderCopy(rxCopy);
  const list = useVetPrescriptions(providerId, petId);
  const issue = useIssuePrescription(providerId, petId);
  const cancel = useCancelPrescription(providerId, petId);
  const send = useSendToRegistry(providerId, petId);
  const defaults = list.data?.prescriberDefaults ?? null;
  const [form, setForm] = useState(() => emptyRx());
  const [problem, setProblem] = useState(null);

  // The vet's matrícula + CUIT from their last prescription: typed once, then filled in.
  useEffect(() => {
    if (!defaults) return;
    setForm((f) =>
      PRESCRIBER_KEYS.some((k) => f[k]) ? f : { ...f, ...Object.fromEntries(PRESCRIBER_KEYS.map((k) => [k, defaults[k] ?? ""])) },
    );
  }, [defaults]);

  if (list.isLoading || list.isError) return null;
  const prescriptions = list.data?.prescriptions ?? [];
  const mode = list.data?.registry?.mode ?? "off";
  const subs = new Map((list.data?.registry?.submissions ?? []).map((s) => [s.prescription_id, s]));
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const herd = form.rve_type !== "companion";

  const submit = (e) => {
    e.preventDefault();
    if (!form.drug_name.trim() || !form.dose.trim() || !form.frequency.trim()) return setProblem("required");
    const body = bodyFromForm(form);
    const { errors } = parseRveInput(body);
    if (errors.length) return setProblem(errors[0]);
    setProblem(null);
    issue.mutate(body, {
      onSuccess: () => {
        toast.success(t.toast.issued);
        setForm(emptyRx(Object.fromEntries(PRESCRIBER_KEYS.map((k) => [k, form[k]]))));
      },
      onError: (err) => {
        if (err.code === "invalid_rve" && err.fields?.length) return setProblem(err.fields[0]);
        toast.error(err.status === 403 ? t.toast.noAccess : t.toast.issueFailed);
      },
    });
  };

  const sendToSenasa = (rx) =>
    send.mutate(rx.id, {
      onSuccess: () => toast.success(t.toast.sent),
      onError: (err) => {
        if (err.code === "missing_fields" && err.fields?.length) {
          return toast.error(fill(t.missing, { fields: err.fields.map((f) => t.fieldNames[f] ?? f).join(", ") }));
        }
        toast.error(err.code === "registry_not_implemented" ? t.toast.notYet : t.toast.sendFailed);
      },
    });

  return (
    <section className="rounded-2xl border border-[#FFD9B3] bg-white p-6" data-testid="prescriptions-card">
      <div className="mb-2 flex items-center gap-2">
        <FileSignature className="h-4 w-4" style={{ color: COLORS.terracotta }} />
        <h2 className="text-base font-bold text-[#3B241B]">{t.title}</h2>
      </div>
      <p className="mb-1 text-sm text-[#7A6254]">{t.intro}</p>
      <p className="mb-4 text-xs text-[#7A6254]" data-testid="rx-registry-mode">
        {mode === "mock" ? t.registryMock : mode === "off" ? t.registryOff : null}
      </p>

      <form
        onSubmit={submit}
        noValidate
        aria-label={t.issue}
        className="mb-5 grid gap-3 rounded-xl border border-[#FFE6CC] bg-[#FFFBF6] p-4 sm:grid-cols-2"
        data-testid="rx-form"
      >
        <div className="sm:col-span-2">
          <label htmlFor="rx-type" className={label}>{t.rveType}</label>
          <select id="rx-type" className={input} value={form.rve_type} onChange={set("rve_type")}>
            {RVE_TYPES.map((k) => (
              <option key={k} value={k}>{t.rveTypes[k]}</option>
            ))}
          </select>
        </div>

        <p className={legend}>{t.sections.product}</p>
        <Input id="rx-drug" text={`${t.drugName} *`} maxLength={200} placeholder={t.drugNamePlaceholder} value={form.drug_name} onChange={set("drug_name")} />
        <Input id="rx-ingredient" text={t.activeIngredient} maxLength={200} value={form.active_ingredient} onChange={set("active_ingredient")} />
        <Input id="rx-presentation" text={t.presentation} maxLength={200} placeholder={t.presentationPlaceholder} value={form.product_presentation} onChange={set("product_presentation")} />
        <Input id="rx-quantity" text={t.quantity} maxLength={60} value={form.quantity} onChange={set("quantity")} />
        <Input id="rx-reg" text={t.senasaReg} maxLength={64} value={form.product_senasa_reg} onChange={set("product_senasa_reg")} />
        <Input id="rx-gtin" text={t.gtin} maxLength={14} inputMode="numeric" value={form.product_gtin} onChange={set("product_gtin")} />
        <Input id="rx-lot" text={t.lot} maxLength={64} value={form.product_lot} onChange={set("product_lot")} />
        <Input id="rx-strength" text={t.strength} maxLength={60} value={form.strength} onChange={set("strength")} />

        <p className={legend}>{t.sections.dosing}</p>
        <Input id="rx-dose" text={`${t.dose} *`} maxLength={120} value={form.dose} onChange={set("dose")} />
        <Input id="rx-frequency" text={`${t.frequency} *`} maxLength={120} placeholder={t.frequencyPlaceholder} value={form.frequency} onChange={set("frequency")} />
        <Input id="rx-duration" text={t.duration} maxLength={120} placeholder={t.durationPlaceholder} value={form.duration} onChange={set("duration")} />
        <Input id="rx-route" text={t.route} maxLength={60} placeholder={t.routePlaceholder} value={form.route} onChange={set("route")} />
        <Input id="rx-diagnosis" text={t.diagnosis} wide maxLength={2000} value={form.diagnosis} onChange={set("diagnosis")} />
        <div className="sm:col-span-2">
          <label htmlFor="rx-instructions" className={label}>{t.instructions}</label>
          <textarea id="rx-instructions" rows={2} maxLength={1000} className={input} value={form.instructions} onChange={set("instructions")} />
        </div>

        {herd && (
          <>
            <p className={legend}>{t.sections.herd}</p>
            <Input id="rx-renspa" text={t.renspa} maxLength={32} value={form.renspa} onChange={set("renspa")} />
            <Input id="rx-animals" text={t.animalCount} type="number" min={1} inputMode="numeric" value={form.animal_count} onChange={set("animal_count")} />
            <Input id="rx-withdrawal" text={t.withdrawal} wide maxLength={200} value={form.withdrawal_period} onChange={set("withdrawal_period")} />
          </>
        )}

        <p className={legend}>{t.sections.owner}</p>
        <div>
          <label htmlFor="rx-doc-type" className={label}>{t.ownerDocType}</label>
          <select id="rx-doc-type" className={input} value={form.owner_doc_type} onChange={set("owner_doc_type")}>
            {OWNER_DOC_TYPES.map((k) => (
              <option key={k} value={k}>{t.ownerDocTypes[k]}</option>
            ))}
          </select>
        </div>
        <Input id="rx-doc-number" text={t.ownerDocNumber} maxLength={32} value={form.owner_doc_number} onChange={set("owner_doc_number")} />

        <p className={legend}>{t.sections.vet}</p>
        <Input id="rx-license" text={t.license} maxLength={32} value={form.prescriber_license_number} onChange={set("prescriber_license_number")} />
        <Input id="rx-jurisdiction" text={t.jurisdiction} maxLength={64} value={form.prescriber_license_jurisdiction} onChange={set("prescriber_license_jurisdiction")} />
        <Input id="rx-cuit" text={t.cuit} maxLength={13} inputMode="numeric" value={form.prescriber_cuit} onChange={set("prescriber_cuit")} />

        {problem && (
          <p role="alert" className="text-sm font-semibold text-[#B23B30] sm:col-span-2">{t.errors[problem] ?? t.errors.required}</p>
        )}
        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={issue.isPending}
            className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"
            style={{ backgroundColor: COLORS.coral }}
          >
            {issue.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {issue.isPending ? t.issuing : t.issue}
          </button>
        </div>
      </form>

      {prescriptions.length === 0 ? (
        <p className="text-sm text-[#7A6254]">{t.empty}</p>
      ) : (
        <ul className="space-y-3">
          {prescriptions.map((rx) => {
            const sub = subs.get(rx.id);
            // Pet fields are checked by the server at send time; here only what the vet typed.
            const missing = rx.rve_type ? missingForRegistry(rx, { name: "-", species: "-" }) : [];
            const canSend = mode !== "off" && rx.status !== "cancelled" && (!sub || ["rejected", "error"].includes(sub.status));
            return (
              <li key={rx.id} className="rounded-xl border border-[#FFE6CC] p-3" data-testid={`rx-${rx.id}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[#3B241B]">
                      {rx.drug_name}
                      {rx.product_presentation ? ` · ${rx.product_presentation}` : ""}
                    </p>
                    <p className="text-sm text-[#7A6254]">{[rx.dose, rx.frequency, rx.duration, rx.route].filter(Boolean).join(" · ")}</p>
                    <p className="mt-1 text-xs text-[#7A6254]">
                      {fill(t.issuedOn, { date: formatDate(rx.issued_at, lang) })}
                      {rx.valid_until ? ` · ${fill(t.validUntil, { date: formatDate(rx.valid_until, lang) })}` : ""}
                    </p>
                    {sub && (
                      <p
                        className="mt-1 flex items-center gap-1 text-xs font-semibold"
                        style={{ color: REGISTRY_COLORS[sub.status] ?? "#9A5B00" }}
                        data-testid={`rx-registry-${rx.id}`}
                      >
                        <ShieldCheck className="h-3 w-3" />
                        {fill(t.registry[sub.status] ?? sub.status, { code: sub.external_id ?? "" })}
                      </p>
                    )}
                    {canSend && missing.length > 0 && (
                      <p className="mt-1 text-xs text-[#9A5B00]" data-testid={`rx-missing-${rx.id}`}>
                        {fill(t.missing, { fields: missing.map((f) => t.fieldNames[f] ?? f).join(", ") })}
                      </p>
                    )}
                  </div>
                  <div className="text-right">
                    <span className="text-xs font-bold" style={{ color: STATUS_COLORS[rx.status] }}>
                      {t.status[rx.status] ?? rx.status}
                    </span>
                    {canSend && rx.rve_type && (
                      <button
                        type="button"
                        className="mt-1 ml-auto flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-white disabled:opacity-60"
                        style={{ backgroundColor: COLORS.coral }}
                        disabled={send.isPending || missing.length > 0}
                        onClick={() => sendToSenasa(rx)}
                        data-testid={`rx-send-${rx.id}`}
                      >
                        <ShieldCheck className="h-3 w-3" />
                        {send.isPending ? t.sendingSenasa : sub ? t.retrySenasa : t.sendSenasa}
                      </button>
                    )}
                    {rx.status === "active" && (
                      <button
                        type="button"
                        className="mt-1 block text-xs font-semibold text-[#B23B30] underline disabled:opacity-60"
                        disabled={cancel.isPending}
                        onClick={() =>
                          cancel.mutate(rx.id, {
                            onSuccess: () => toast.success(t.toast.cancelled),
                            onError: () => toast.error(t.toast.cancelFailed),
                          })
                        }
                      >
                        {t.cancel}
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
