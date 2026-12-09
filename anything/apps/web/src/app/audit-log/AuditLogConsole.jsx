import { useCallback, useEffect, useState } from "react";
import AdminConsoleNav, { SIGN_IN_HREF } from "@/components/admin/AdminConsoleNav";

// /audit-log — the admin audit log (0166), read-only. Its only data source is the admin-only GET /api/admin/audit-log
// (app_is_admin() gate + the table's admin-only RLS policy). Newest first, filter by action and by who did it, "Load more"
// pages back. No personal data is ever shown: the log stores ids, handles and a few flags, never emails or content.

export const AUDIT_ACTION_KEYS = [
  "report_hide",
  "report_remove",
  "report_dismiss",
  "report_ban",
  "claim_approve",
  "claim_reject",
  "signin_success",
  "signin_failure",
  "signin_rate_limited",
  "signin_no_access",
];

export const STRINGS = {
  en: {
    title: "Audit log",
    subtitle: "Every admin action and every sign-in attempt on this site. Read-only.",
    filterAction: "Action",
    allActions: "All actions",
    filterActor: "Who (handle)",
    apply: "Apply",
    clear: "Clear",
    when: "When",
    who: "Who",
    what: "What",
    target: "Target",
    details: "Details",
    nobody: "—",
    loading: "Loading…",
    loadMore: "Load more",
    signInPrompt: "Please sign in to continue.",
    goToSignIn: "Go to sign in",
    noAccess: "You don't have access to the audit log.",
    loadError: "Couldn't load the audit log.",
    retry: "Retry",
    empty: "Nothing recorded yet.",
    emptyFiltered: "Nothing matches these filters.",
    unavailable: "The audit log is not set up on this server yet.",
    actions: {
      report_hide: "Report: content hidden",
      report_remove: "Report: content removed",
      report_dismiss: "Report: dismissed",
      report_ban: "Report: author banned",
      claim_approve: "Business request: approved",
      claim_reject: "Business request: rejected",
      signin_success: "Sign-in",
      signin_failure: "Sign-in failed",
      signin_rate_limited: "Sign-in blocked (too many attempts)",
      signin_no_access: "Sign-in without access",
    },
    targets: { report: "Report", provider_claim: "Business request", account: "Account" },
    meta: { ban: "ban", decision: "action", with_note: "with note", provider_id: "business" },
    yes: "yes",
    no: "no",
    langToggle: "ES",
  },
  es: {
    title: "Registro de auditoría",
    subtitle: "Cada acción de un admin y cada intento de inicio de sesión en este sitio. Solo lectura.",
    filterAction: "Acción",
    allActions: "Todas las acciones",
    filterActor: "Quién (usuario)",
    apply: "Aplicar",
    clear: "Limpiar",
    when: "Cuándo",
    who: "Quién",
    what: "Qué",
    target: "Sobre",
    details: "Detalle",
    nobody: "—",
    loading: "Cargando…",
    loadMore: "Ver más",
    signInPrompt: "Iniciá sesión para continuar.",
    goToSignIn: "Ir a iniciar sesión",
    noAccess: "No tenés acceso al registro de auditoría.",
    loadError: "No se pudo cargar el registro de auditoría.",
    retry: "Reintentar",
    empty: "Todavía no hay nada registrado.",
    emptyFiltered: "Nada coincide con estos filtros.",
    unavailable: "El registro de auditoría todavía no está configurado en este servidor.",
    actions: {
      report_hide: "Reporte: contenido ocultado",
      report_remove: "Reporte: contenido quitado",
      report_dismiss: "Reporte: descartado",
      report_ban: "Reporte: autor baneado",
      claim_approve: "Solicitud de negocio: aprobada",
      claim_reject: "Solicitud de negocio: rechazada",
      signin_success: "Inicio de sesión",
      signin_failure: "Inicio de sesión fallido",
      signin_rate_limited: "Inicio de sesión bloqueado (demasiados intentos)",
      signin_no_access: "Inicio de sesión sin acceso",
    },
    targets: { report: "Reporte", provider_claim: "Solicitud de negocio", account: "Cuenta" },
    meta: { ban: "baneo", decision: "acción", with_note: "con nota", provider_id: "negocio" },
    yes: "sí",
    no: "no",
    langToggle: "EN",
  },
};

function detectLang() {
  if (typeof navigator === "undefined") return "es";
  const l = (navigator.language || "es").toLowerCase();
  return l.startsWith("en") ? "en" : "es";
}

const DATE_LOCALE = { en: "en-GB", es: "es-AR" };

function fmtWhen(iso, lang) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(DATE_LOCALE[lang], {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

export function describeMetadata(metadata, t) {
  return Object.entries(metadata ?? {})
    .map(([key, value]) => {
      const label = t.meta[key] ?? key;
      const shown = typeof value === "boolean" ? (value ? t.yes : t.no) : String(value);
      return `${label}: ${shown}`;
    })
    .join(" · ");
}

export default function AuditLogConsole() {
  const [lang, setLang] = useState(detectLang);
  const t = STRINGS[lang];

  const [action, setAction] = useState("");
  const [actorInput, setActorInput] = useState("");
  const [actor, setActor] = useState("");
  const [entries, setEntries] = useState([]);
  const [nextBefore, setNextBefore] = useState(null);
  // 'loading' | 'ok' | 'unauth' | 'forbidden' | 'error' | 'unavailable'
  const [state, setState] = useState("loading");
  const [loadingMore, setLoadingMore] = useState(false);

  const fetchPage = useCallback(
    async (before) => {
      const params = new URLSearchParams();
      if (action) params.set("action", action);
      if (actor) params.set("actor", actor);
      if (before) params.set("before", String(before));
      const res = await fetch(`/api/admin/audit-log?${params.toString()}`);
      if (res.status === 401) return { state: "unauth" };
      if (res.status === 403) return { state: "forbidden" };
      if (!res.ok) return { state: "error" };
      const data = await res.json().catch(() => ({}));
      if (data.unavailable) return { state: "unavailable", entries: [], next: null };
      return {
        state: "ok",
        entries: Array.isArray(data.entries) ? data.entries : [],
        next: data.next_before ?? null,
      };
    },
    [action, actor],
  );

  const load = useCallback(async () => {
    setState("loading");
    try {
      const page = await fetchPage(null);
      setEntries(page.entries ?? []);
      setNextBefore(page.next ?? null);
      setState(page.state);
    } catch {
      setState("error");
    }
  }, [fetchPage]);

  useEffect(() => {
    load();
  }, [load]);

  const loadMore = useCallback(async () => {
    if (!nextBefore) return;
    setLoadingMore(true);
    try {
      const page = await fetchPage(nextBefore);
      if (page.state === "ok") {
        setEntries((prev) => [...prev, ...page.entries]);
        setNextBefore(page.next);
      } else {
        setState(page.state);
      }
    } catch {
      setState("error");
    } finally {
      setLoadingMore(false);
    }
  }, [fetchPage, nextBefore]);

  const filtered = Boolean(action || actor);

  return (
    <div className="min-h-screen w-full bg-[#FFF7EF] p-4 sm:p-8">
      <div className="mx-auto w-full max-w-5xl">
        <AdminConsoleNav active="auditLog" lang={lang} />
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

        <form
          className="mb-5 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setActor(actorInput.trim().replace(/^@/, ""));
          }}
        >
          <label className="text-sm font-semibold text-[#3B241B]">
            {t.filterAction}
            <select
              value={action}
              onChange={(e) => setAction(e.target.value)}
              className="mt-1 block rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-[#E7D3C2]"
            >
              <option value="">{t.allActions}</option>
              {AUDIT_ACTION_KEYS.map((key) => (
                <option key={key} value={key}>
                  {t.actions[key]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-semibold text-[#3B241B]">
            {t.filterActor}
            <input
              value={actorInput}
              onChange={(e) => setActorInput(e.target.value)}
              className="mt-1 block rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-[#E7D3C2]"
              maxLength={64}
            />
          </label>
          <button type="submit" className="rounded-xl bg-[#FF6F61] px-4 py-2 text-sm font-bold text-white">
            {t.apply}
          </button>
          {filtered && (
            <button
              type="button"
              onClick={() => {
                setAction("");
                setActor("");
                setActorInput("");
              }}
              className="rounded-xl bg-white px-4 py-2 text-sm font-bold text-[#7A6254] ring-1 ring-[#E7D3C2]"
            >
              {t.clear}
            </button>
          )}
        </form>

        {state === "loading" && <p className="text-[#7A6254]">{t.loading}</p>}

        {state === "unauth" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="mb-4 text-[#3B241B]">{t.signInPrompt}</p>
            <a
              href={SIGN_IN_HREF("/audit-log")}
              className="inline-block rounded-xl bg-[#FF6F61] px-4 py-3 font-bold text-white"
            >
              {t.goToSignIn}
            </a>
          </div>
        )}

        {state === "forbidden" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="text-[#3B241B]">{t.noAccess}</p>
          </div>
        )}

        {state === "error" && (
          <div className="rounded-2xl bg-white p-6 text-center shadow">
            <p className="mb-3 text-[#3B241B]">{t.loadError}</p>
            <button type="button" onClick={load} className="rounded-xl bg-[#FF6F61] px-4 py-2 font-bold text-white">
              {t.retry}
            </button>
          </div>
        )}

        {(state === "unavailable" || (state === "ok" && entries.length === 0)) && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="text-[#7A6254]">
              {state === "unavailable" ? t.unavailable : filtered ? t.emptyFiltered : t.empty}
            </p>
          </div>
        )}

        {state === "ok" && entries.length > 0 && (
          <>
            <div className="overflow-x-auto rounded-2xl bg-white shadow">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-[#7A6254]">
                  <tr>
                    <th className="px-4 py-3">{t.when}</th>
                    <th className="px-4 py-3">{t.who}</th>
                    <th className="px-4 py-3">{t.what}</th>
                    <th className="px-4 py-3">{t.target}</th>
                    <th className="px-4 py-3">{t.details}</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => (
                    <tr key={e.id} className="border-t border-[#FFF1E2] text-[#3B241B]">
                      <td className="whitespace-nowrap px-4 py-2">{fmtWhen(e.created_at, lang)}</td>
                      <td className="px-4 py-2">
                        {e.actor ? (e.actor.username ? `@${e.actor.username}` : `#${e.actor.id}`) : t.nobody}
                      </td>
                      <td className="px-4 py-2">{t.actions[e.action] ?? e.action}</td>
                      <td className="whitespace-nowrap px-4 py-2">
                        {e.target_type ? `${t.targets[e.target_type] ?? e.target_type} #${e.target_id}` : t.nobody}
                      </td>
                      <td className="px-4 py-2 text-[#7A6254]">{describeMetadata(e.metadata, t) || t.nobody}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {nextBefore && (
              <div className="mt-4 text-center">
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="rounded-xl bg-white px-4 py-2 text-sm font-bold text-[#7A6254] ring-1 ring-[#E7D3C2]"
                >
                  {loadingMore ? t.loading : t.loadMore}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
