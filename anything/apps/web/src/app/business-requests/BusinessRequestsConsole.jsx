import { useCallback, useEffect, useState } from "react";
import AdminConsoleNav, { SIGN_IN_HREF } from "@/components/admin/AdminConsoleNav";

// The "this is my business" review queue of the admin console. It reads GET /api/admin/provider-claims and decides through
// POST /api/admin/provider-claims/[id]/decision. BOTH are gated server-side by app_is_admin() (0114/0125): a non-admin gets
// 403 and this screen renders a bare "no access" state with NO claim data, so the gate is the API's (the only source of
// rows is the admin-only endpoint). Empty queue = an empty state; nothing is invented.
//
// Approving transfers the listing to the requester (ownership + staff row, and every other pending request on that listing
// is rejected), so it takes a second, explicit confirmation. Rejecting is confirmed the same way for symmetry. The optional
// note is stored with the claim as the reviewer's note. Like the moderation screen, the chrome ships as a self-contained
// EN/ES map picked from navigator.language, with a manual toggle; the text of a request is shown as the requester wrote it.

const STATUS_TAB_KEYS = ["pending", "approved", "rejected", "all"];

const STRINGS = {
  en: {
    title: "Business requests",
    subtitle:
      "People asking to take over a business listing. Approving makes the requester the owner of the listing; rejecting leaves it unclaimed.",
    tabs: { pending: "Pending", approved: "Approved", rejected: "Rejected", all: "All" },
    statusLabel: { pending: "pending", approved: "approved", rejected: "rejected", withdrawn: "withdrawn" },
    loading: "Loading…",
    signInPrompt: "Please sign in to continue.",
    goToSignIn: "Go to sign in",
    noAccess: "You don't have access to the business requests.",
    loadError: "Couldn't load the business requests.",
    retry: "Retry",
    emptyQueue: (status) => `Nothing here — there are no ${status} requests.`,
    business: "Business",
    listing: "Listing",
    requestedBy: "Requested by",
    method: "Verification method",
    theirNote: "Their note",
    evidence: "What they sent",
    requested: "Requested",
    decided: "Decided",
    reviewerNote: "Reviewer note",
    noteLabel: "Note (optional)",
    notePlaceholder: "Why you approved or rejected it",
    approve: "Approve",
    reject: "Reject",
    cancel: "Cancel",
    confirmApprove: "Confirm approval",
    confirmReject: "Confirm rejection",
    approveWarning: (who, business) =>
      `@${who} will become the owner of ${business}. Any other pending request for it will be rejected.`,
    rejectWarning: (who, business) => `The request from @${who} for ${business} will be rejected.`,
    working: "Working…",
    actionFailedNetwork: "Action failed — network error.",
    actionFailedStatus: (s) => `Action failed (${s})`,
    unknownUser: "unknown",
    methods: { phone: "phone", email: "email", document: "document", other: "other" },
    langToggle: "ES",
  },
  es: {
    title: "Solicitudes de negocios",
    subtitle:
      "Personas que piden quedarse con la ficha de un negocio. Aprobar convierte a quien lo pidió en dueño de la ficha; rechazar la deja sin reclamar.",
    tabs: { pending: "Pendientes", approved: "Aprobadas", rejected: "Rechazadas", all: "Todas" },
    statusLabel: { pending: "pendiente", approved: "aprobada", rejected: "rechazada", withdrawn: "retirada" },
    loading: "Cargando…",
    signInPrompt: "Iniciá sesión para continuar.",
    goToSignIn: "Ir a iniciar sesión",
    noAccess: "No tenés acceso a las solicitudes de negocios.",
    loadError: "No se pudieron cargar las solicitudes de negocios.",
    retry: "Reintentar",
    emptyQueue: (status) => `Nada por acá — no hay solicitudes ${status}.`,
    business: "Negocio",
    listing: "Ficha",
    requestedBy: "Pedido por",
    method: "Método de verificación",
    theirNote: "Su nota",
    evidence: "Lo que envió",
    requested: "Pedido",
    decided: "Resuelto",
    reviewerNote: "Nota de revisión",
    noteLabel: "Nota (opcional)",
    notePlaceholder: "Por qué lo aprobaste o rechazaste",
    approve: "Aprobar",
    reject: "Rechazar",
    cancel: "Cancelar",
    confirmApprove: "Confirmar aprobación",
    confirmReject: "Confirmar rechazo",
    approveWarning: (who, business) =>
      `@${who} va a ser dueño/a de ${business}. Cualquier otra solicitud pendiente de esta ficha se rechaza.`,
    rejectWarning: (who, business) => `Se rechaza la solicitud de @${who} para ${business}.`,
    working: "Procesando…",
    actionFailedNetwork: "Falló la acción — error de red.",
    actionFailedStatus: (s) => `Falló la acción (${s})`,
    unknownUser: "desconocido",
    methods: { phone: "teléfono", email: "email", document: "documento", other: "otro" },
    langToggle: "EN",
  },
};

function detectLang() {
  if (typeof navigator === "undefined") return "en";
  const l = (navigator.language || "en").toLowerCase();
  return l.startsWith("es") ? "es" : "en";
}

const DATE_LOCALE = { en: "en-GB", es: "es-ES" };

function fmtAbsolute(iso, lang) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(DATE_LOCALE[lang] || "en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

const STATUS_STYLES = {
  pending: "bg-amber-100 text-amber-800",
  approved: "bg-green-100 text-green-800",
  rejected: "bg-gray-200 text-gray-700",
  withdrawn: "bg-gray-100 text-gray-600",
};

// What the requester attached, as label/value text. The reviewer's own note lives in the same object (decision_note) and is
// shown separately. Values are rendered as text only (never as links): they are whatever the requester typed.
export function evidenceEntries(evidence) {
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) return [];
  return Object.entries(evidence)
    .filter(([key]) => key !== "decision_note")
    .map(([key, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return [key, (text ?? "").slice(0, 500)];
    });
}

export default function BusinessRequestsConsole() {
  const [lang, setLang] = useState(detectLang);
  const t = STRINGS[lang];

  const [status, setStatus] = useState("pending");
  const [claims, setClaims] = useState([]);
  // 'loading' | 'ok' | 'unauth' (401) | 'forbidden' (403) | 'error'
  const [state, setState] = useState("loading");
  // The claim being confirmed: { id, decision } — nothing is sent until its confirm button.
  const [confirming, setConfirming] = useState(null);
  const [notes, setNotes] = useState({});
  const [actingId, setActingId] = useState(null);
  const [actionError, setActionError] = useState(null);

  const load = useCallback(async () => {
    setState("loading");
    setActionError(null);
    try {
      const res = await fetch(`/api/admin/provider-claims?status=${encodeURIComponent(status)}`);
      if (res.status === 401) return setState("unauth");
      if (res.status === 403) return setState("forbidden");
      if (!res.ok) return setState("error");
      const data = await res.json().catch(() => ({}));
      setClaims(Array.isArray(data.claims) ? data.claims : []);
      setState("ok");
    } catch {
      setState("error");
    }
  }, [status]);

  useEffect(() => {
    setConfirming(null);
    load();
  }, [load]);

  const decide = useCallback(
    async (claim, decision) => {
      setActingId(claim.id);
      setActionError(null);
      const note = (notes[claim.id] || "").trim();
      try {
        const res = await fetch(`/api/admin/provider-claims/${claim.id}/decision`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(note ? { decision, note } : { decision }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          setActionError(data.error || t.actionFailedStatus(res.status));
          return;
        }
        setConfirming(null);
        await load();
      } catch {
        setActionError(t.actionFailedNetwork);
      } finally {
        setActingId(null);
      }
    },
    [notes, load, t],
  );

  const pendingCount = state === "ok" && status === "pending" ? claims.length : null;

  return (
    <div className="min-h-screen w-full bg-[#FFF7EF] p-4 sm:p-8">
      <div className="mx-auto w-full max-w-4xl">
        <AdminConsoleNav active="businessRequests" lang={lang} />
        <header className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#3B241B]">{t.title}</h1>
            <p className="mt-1 text-sm text-[#7A6254]">{t.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => setLang((l) => (l === "en" ? "es" : "en"))}
            aria-label="Toggle language"
            className="shrink-0 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-[#7A6254] ring-1 ring-[#E7D3C2]"
          >
            {t.langToggle}
          </button>
        </header>

        <div className="mb-5 flex flex-wrap gap-2" role="tablist" aria-label="Request status">
          {STATUS_TAB_KEYS.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={status === key}
              onClick={() => setStatus(key)}
              className={
                "rounded-full px-4 py-2 text-sm font-semibold transition-colors " +
                (status === key
                  ? "bg-[#FF6F61] text-white"
                  : "bg-white text-[#7A6254] hover:bg-[#FFE8D6]")
              }
            >
              {t.tabs[key]}
              {key === "pending" && pendingCount != null ? ` (${pendingCount})` : ""}
            </button>
          ))}
        </div>

        {state === "loading" && <p className="text-[#7A6254]">{t.loading}</p>}

        {state === "unauth" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="mb-4 text-[#3B241B]">{t.signInPrompt}</p>
            <a
              href={SIGN_IN_HREF("/business-requests")}
              className="inline-block rounded-xl bg-[#FF6F61] px-4 py-3 font-bold text-white"
            >
              {t.goToSignIn}
            </a>
          </div>
        )}

        {state === "forbidden" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <div className="mb-3 text-4xl">🔒</div>
            <p className="text-[#3B241B]">{t.noAccess}</p>
          </div>
        )}

        {state === "error" && (
          <div className="rounded-2xl bg-white p-6 text-center shadow">
            <p className="mb-3 text-[#3B241B]">{t.loadError}</p>
            <button
              type="button"
              onClick={load}
              className="rounded-xl bg-[#FF6F61] px-4 py-2 font-bold text-white"
            >
              {t.retry}
            </button>
          </div>
        )}

        {state === "ok" && claims.length === 0 && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <div className="mb-2 text-4xl">✅</div>
            <p className="text-[#7A6254]">{t.emptyQueue(t.tabs[status].toLowerCase())}</p>
          </div>
        )}

        {state === "ok" && claims.length > 0 && (
          <>
            {actionError && (
              <div role="alert" className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600">
                {actionError}
              </div>
            )}
            <ul className="space-y-4">
              {claims.map((claim) => (
                <ClaimCard
                  key={claim.id}
                  claim={claim}
                  t={t}
                  lang={lang}
                  busy={actingId === claim.id}
                  confirming={confirming?.id === claim.id ? confirming.decision : null}
                  note={notes[claim.id] || ""}
                  onNote={(value) => setNotes((prev) => ({ ...prev, [claim.id]: value }))}
                  onAsk={(decision) => {
                    setActionError(null);
                    setConfirming({ id: claim.id, decision });
                  }}
                  onCancel={() => setConfirming(null)}
                  onConfirm={(decision) => decide(claim, decision)}
                />
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

function ClaimCard({ claim, t, lang, busy, confirming, note, onNote, onAsk, onCancel, onConfirm }) {
  const isPending = claim.status === "pending";
  const business = claim.provider_name || `#${claim.provider_id}`;
  const handle = claim.claimant_username || t.unknownUser;
  const entries = evidenceEntries(claim.evidence);
  const statusText = t.statusLabel[claim.status] || claim.status;
  const method = claim.method ? t.methods[claim.method] || claim.method : null;
  const noteId = `claim-note-${claim.id}`;

  return (
    <li className="rounded-2xl bg-white p-5 shadow" data-testid="claim-card">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-lg font-bold text-[#3B241B]">{claim.provider_name || `#${claim.provider_id}`}</span>
        {claim.provider_type && (
          <span className="rounded-full bg-[#FFE8D6] px-2 py-0.5 text-xs font-semibold text-[#B25A3E]">
            {claim.provider_type}
          </span>
        )}
        <span
          className={
            "rounded-full px-2 py-0.5 text-xs font-semibold " +
            (STATUS_STYLES[claim.status] || "bg-gray-100 text-gray-700")
          }
        >
          {statusText}
        </span>
      </div>

      <p className="mt-2 text-sm text-[#7A6254]">
        <span className="font-semibold text-[#3B241B]">{t.requestedBy}:</span> @{handle}
        {claim.claimant_full_name ? ` · ${claim.claimant_full_name}` : ""}
        {claim.claimant_user_profile_id ? ` (#${claim.claimant_user_profile_id})` : ""}
      </p>
      {claim.provider_slug && (
        <p className="mt-1 text-sm text-[#7A6254]">
          <span className="font-semibold text-[#3B241B]">{t.listing}:</span> {claim.provider_slug} (#
          {claim.provider_id})
        </p>
      )}
      {method && (
        <p className="mt-1 text-sm text-[#7A6254]">
          <span className="font-semibold text-[#3B241B]">{t.method}:</span> {method}
        </p>
      )}
      {claim.note && (
        <p className="mt-1 break-words text-sm text-[#7A6254]">
          <span className="font-semibold text-[#3B241B]">{t.theirNote}:</span> {claim.note}
        </p>
      )}
      {entries.length > 0 && (
        <div className="mt-1 text-sm text-[#7A6254]">
          <span className="font-semibold text-[#3B241B]">{t.evidence}:</span>
          <ul className="ml-4 mt-0.5 list-disc break-words">
            {entries.map(([key, value]) => (
              <li key={key}>
                {key}: {value}
              </li>
            ))}
          </ul>
        </div>
      )}
      {claim.decision_note && (
        <p className="mt-1 break-words text-sm text-[#7A6254]">
          <span className="font-semibold text-[#3B241B]">{t.reviewerNote}:</span> {claim.decision_note}
        </p>
      )}

      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#A08974]">
        <span>
          {t.requested}: <span title={claim.created_at}>{fmtAbsolute(claim.created_at, lang)}</span>
        </span>
        {claim.decided_at && (
          <span>
            {t.decided}: {fmtAbsolute(claim.decided_at, lang)}
          </span>
        )}
      </div>

      {isPending && (
        <div className="mt-4 border-t border-[#F3E4D6] pt-4">
          {confirming ? (
            <>
              <p className="mb-3 text-sm font-semibold text-[#3B241B]">
                {confirming === "approve" ? t.approveWarning(handle, business) : t.rejectWarning(handle, business)}
              </p>
              <label htmlFor={noteId} className="mb-1 block text-sm text-[#3B241B]">
                {t.noteLabel}
              </label>
              <textarea
                id={noteId}
                value={note}
                onChange={(e) => onNote(e.target.value)}
                maxLength={2000}
                rows={2}
                placeholder={t.notePlaceholder}
                className="mb-3 w-full rounded-xl border border-[#E7D3C2] px-3 py-2 text-sm text-[#3B241B]"
              />
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onConfirm(confirming)}
                  className="rounded-xl bg-[#FF6F61] px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                >
                  {busy ? t.working : confirming === "approve" ? t.confirmApprove : t.confirmReject}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onCancel}
                  className="rounded-xl bg-white px-4 py-2 text-sm font-bold text-[#7A6254] ring-1 ring-[#E7D3C2] disabled:opacity-50"
                >
                  {t.cancel}
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => onAsk("approve")}
                className="rounded-xl bg-[#FF6F61] px-4 py-2 text-sm font-bold text-white"
              >
                {t.approve}
              </button>
              <button
                type="button"
                onClick={() => onAsk("reject")}
                className="rounded-xl bg-white px-4 py-2 text-sm font-bold text-[#7A6254] ring-1 ring-[#E7D3C2]"
              >
                {t.reject}
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}
