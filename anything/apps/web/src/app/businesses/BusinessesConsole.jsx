import { useCallback, useEffect, useState } from "react";
import AdminConsoleNav, { SIGN_IN_HREF } from "@/components/admin/AdminConsoleNav";

// /businesses — on arrival, a list (real businesses, pending requests, published, drafts, directory; 0195
// app_admin_list_businesses) with bookings in the last 30 days, 50 a page; or find a listing and see its verification
// status (claim status) and the full history of "this is my business" requests on it (0169; owner + support).
// Read-only: decisions stay on /business-requests. A request's evidence and note are never shown here.

export const STRINGS = {
  en: {
    title: "Businesses",
    subtitle: "Pick a list, or search by name, slug or listing number to see the request history.",
    search: "Search",
    placeholder: "Name, slug or number",
    hint: "Type at least 2 characters.",
    loading: "Searching…",
    none: "No listing matches.",
    listing: "Listing",
    type: "Type",
    visibility: "Visibility",
    verification: "Verification",
    origin: "Origin",
    owner: "Owner",
    created: "Created",
    history: "Requests",
    noRequests: "No requests yet.",
    bookings30: "Bookings (30 days)",
    views: { real: "Businesses on PawPi", pending: "Pending requests", published: "Published", draft: "Drafts", directory: "Directory listings" },
    count: (shown, total) => `${shown} of ${total} listings`,
    listEmpty: "No listing in this list.",
    prev: "Previous",
    next: "Next",
    clear: "Back to the list",
    requestBy: (who) => `by @${who}`,
    decidedBy: (who) => `decided by @${who}`,
    unknown: "unknown",
    statuses: { draft: "Draft", published: "Published" },
    claim: { unclaimed: "Unclaimed (directory)", pending: "Request pending", claimed: "Owned" },
    requestStatus: { pending: "pending", approved: "approved", rejected: "rejected", withdrawn: "withdrawn" },
    methods: { phone: "phone", email: "email", document: "document", other: "other" },
    sources: { directory: "PawPi directory", owner: "Created by its owner" },
    none_: "—",
    signInPrompt: "Please sign in to continue.",
    goToSignIn: "Go to sign in",
    noAccess: "You don't have access to businesses.",
    loadError: "Couldn't search businesses.",
    unavailable: "Business search is not set up on this server yet.",
    langToggle: "ES",
  },
  es: {
    title: "Negocios",
    subtitle: "Elegí una lista, o buscá por nombre, slug o número de ficha para ver el historial de solicitudes.",
    search: "Buscar",
    placeholder: "Nombre, slug o número",
    hint: "Escribí al menos 2 caracteres.",
    loading: "Buscando…",
    none: "Ninguna ficha coincide.",
    listing: "Ficha",
    type: "Tipo",
    visibility: "Visibilidad",
    verification: "Verificación",
    origin: "Origen",
    owner: "Dueño/a",
    created: "Creada",
    history: "Solicitudes",
    noRequests: "Todavía no hay solicitudes.",
    bookings30: "Reservas (30 días)",
    views: { real: "Negocios en PawPi", pending: "Solicitudes pendientes", published: "Publicados", draft: "Borradores", directory: "Fichas del directorio" },
    count: (shown, total) => `${shown} de ${total} fichas`,
    listEmpty: "No hay fichas en esta lista.",
    prev: "Anterior",
    next: "Siguiente",
    clear: "Volver a la lista",
    requestBy: (who) => `de @${who}`,
    decidedBy: (who) => `decidida por @${who}`,
    unknown: "desconocido",
    statuses: { draft: "Borrador", published: "Publicada" },
    claim: { unclaimed: "Sin reclamar (directorio)", pending: "Solicitud pendiente", claimed: "Con dueño/a" },
    requestStatus: { pending: "pendiente", approved: "aprobada", rejected: "rechazada", withdrawn: "retirada" },
    methods: { phone: "teléfono", email: "email", document: "documento", other: "otro" },
    sources: { directory: "Directorio de PawPi", owner: "Creada por su dueño/a" },
    none_: "—",
    signInPrompt: "Iniciá sesión para continuar.",
    goToSignIn: "Ir a iniciar sesión",
    noAccess: "No tenés acceso a los negocios.",
    loadError: "No se pudieron buscar negocios.",
    unavailable: "La búsqueda de negocios todavía no está configurada en este servidor.",
    langToggle: "EN",
  },
};

function detectLang() {
  if (typeof navigator === "undefined") return "es";
  return (navigator.language || "es").toLowerCase().startsWith("en") ? "en" : "es";
}

const DATE_LOCALE = { en: "en-GB", es: "es-AR" };
function fmtDate(iso, lang) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(DATE_LOCALE[lang], { day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

const CLAIM_STYLES = {
  unclaimed: "bg-gray-100 text-gray-700",
  pending: "bg-amber-100 text-amber-800",
  claimed: "bg-green-100 text-green-800",
};

const VIEWS = ["real", "pending", "published", "draft", "directory"];
const PAGE_SIZE = 50;

function BusinessTable({ businesses, t, lang }) {
  return (
    <div className="overflow-x-auto rounded-2xl bg-white shadow">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-[#7A6254]">
          <tr>
            <th className="px-4 py-3">{t.listing}</th>
            <th className="px-4 py-3">{t.type}</th>
            <th className="px-4 py-3">{t.visibility}</th>
            <th className="px-4 py-3">{t.verification}</th>
            <th className="px-4 py-3">{t.owner}</th>
            <th className="px-4 py-3 text-right">{t.bookings30}</th>
            <th className="px-4 py-3 text-right">{t.history}</th>
            <th className="px-4 py-3">{t.created}</th>
          </tr>
        </thead>
        <tbody>
          {businesses.map((b) => (
            <tr key={b.id} className="border-t border-[#FFF1E2] text-[#3B241B]">
              <td className="px-4 py-2">
                <span className="font-bold">{b.name}</span> <span className="text-xs text-[#7A6254]">#{b.id}</span>
              </td>
              <td className="px-4 py-2">{b.provider_type}</td>
              <td className="px-4 py-2">{t.statuses[b.status] ?? b.status}</td>
              <td className="px-4 py-2">
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${CLAIM_STYLES[b.claim_status] ?? CLAIM_STYLES.unclaimed}`}>
                  {t.claim[b.claim_status] ?? b.claim_status}
                </span>
              </td>
              <td className="px-4 py-2">{b.owner ? (b.owner.username ? `@${b.owner.username}` : `#${b.owner.id}`) : t.none_}</td>
              <td className="px-4 py-2 text-right">{b.bookings_30d ?? 0}</td>
              <td className="px-4 py-2 text-right">{b.claims.length}</td>
              <td className="whitespace-nowrap px-4 py-2">{fmtDate(b.created_at, lang) ?? t.none_}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Row({ label, children }) {
  return (
    <div className="flex gap-2 text-sm">
      <span className="w-28 shrink-0 text-[#7A6254]">{label}</span>
      <span className="text-[#3B241B]">{children}</span>
    </div>
  );
}

function BusinessCard({ business: b, t, lang }) {
  const origin = b.is_directory_listing ? t.sources.directory : t.sources.owner;
  return (
    <li className="rounded-2xl bg-white p-5 shadow">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-[#3B241B]">
          {b.name} <span className="text-sm font-normal text-[#7A6254]">#{b.id} · {b.slug}</span>
        </h2>
        <span className={`rounded-full px-3 py-1 text-xs font-bold ${CLAIM_STYLES[b.claim_status] ?? CLAIM_STYLES.unclaimed}`}>
          {t.claim[b.claim_status] ?? b.claim_status}
        </span>
      </div>
      <div className="space-y-1">
        <Row label={t.type}>{b.provider_type}</Row>
        <Row label={t.visibility}>{t.statuses[b.status] ?? b.status}</Row>
        <Row label={t.origin}>{origin}</Row>
        <Row label={t.owner}>{b.owner ? (b.owner.username ? `@${b.owner.username}` : `#${b.owner.id}`) : t.none_}</Row>
        <Row label={t.created}>{fmtDate(b.created_at, lang) ?? t.none_}</Row>
      </div>
      <h3 className="mt-4 text-sm font-bold text-[#3B241B]">{t.history}</h3>
      {b.claims.length === 0 ? (
        <p className="text-sm text-[#7A6254]">{t.noRequests}</p>
      ) : (
        <ul className="mt-1 space-y-1 text-sm text-[#3B241B]">
          {b.claims.map((c) => (
            <li key={c.id}>
              {fmtDate(c.created_at, lang)} · {t.requestStatus[c.status] ?? c.status} ·{" "}
              {t.requestBy(c.claimant_username ?? t.unknown)}
              {c.method ? ` · ${t.methods[c.method] ?? c.method}` : ""}
              {c.decided_at
                ? ` · ${fmtDate(c.decided_at, lang)}${c.decided_by_username ? ` ${t.decidedBy(c.decided_by_username)}` : ""}`
                : ""}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default function BusinessesConsole() {
  const [lang, setLang] = useState(detectLang);
  const t = STRINGS[lang];
  const [query, setQuery] = useState("");
  // 'idle' | 'loading' | 'ok' | 'unauth' | 'forbidden' | 'error' | 'unavailable'
  const [state, setState] = useState("loading");
  const [businesses, setBusinesses] = useState([]);
  // mode: 'list' (the arrival list, by view) or 'search'. listReady: false when the server has no list yet (before 0195).
  const [mode, setMode] = useState("list");
  const [listReady, setListReady] = useState(true);
  const [view, setView] = useState("real");
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);

  const fetchBusinesses = useCallback(async (url, onBody) => {
    setState("loading");
    try {
      const res = await fetch(url);
      if (res.status === 401) return setState("unauth");
      if (res.status === 403) return setState("forbidden");
      if (!res.ok) return setState("error");
      const body = await res.json().catch(() => ({}));
      onBody(body);
    } catch {
      setState("error");
    }
  }, []);

  const loadList = useCallback(
    (v, p) =>
      fetchBusinesses(`/api/admin/businesses?view=${v}&page=${p}`, (body) => {
        if (body.unavailable) {
          setListReady(false);
          setBusinesses([]);
          return setState("idle");
        }
        setBusinesses(Array.isArray(body.businesses) ? body.businesses : []);
        setTotal(Number(body.total) || 0);
        setState("ok");
      }),
    [fetchBusinesses],
  );

  useEffect(() => {
    if (mode === "list") loadList(view, page);
  }, [mode, view, page, loadList]);

  const search = useCallback(
    async (q) => {
      if (q.trim().length < 2) {
        if (q.trim().length === 0 && listReady) return setMode("list");
        setMode("search");
        setBusinesses([]);
        return setState("idle");
      }
      setMode("search");
      await fetchBusinesses(`/api/admin/businesses?q=${encodeURIComponent(q.trim())}`, (body) => {
        if (body.unavailable) return setState("unavailable");
        setBusinesses(Array.isArray(body.businesses) ? body.businesses : []);
        setState("ok");
      });
    },
    [fetchBusinesses, listReady],
  );

  const lastPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);

  return (
    <div className="min-h-screen w-full bg-[#FFF7EF] p-4 sm:p-8">
      <div className="mx-auto w-full max-w-5xl">
        <AdminConsoleNav active="businesses" lang={lang} />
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
          role="search"
          className="mb-5 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            search(query);
          }}
        >
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.placeholder}
            aria-label={t.search}
            maxLength={120}
            autoComplete="off"
            className="min-w-0 flex-1 rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-[#E7D3C2]"
          />
          <button type="submit" className="rounded-xl bg-[#FF6F61] px-4 py-2 text-sm font-bold text-white">
            {t.search}
          </button>
        </form>

        {listReady && (
          <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label={t.title}>
            {VIEWS.map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={mode === "list" && view === v}
                onClick={() => {
                  setQuery("");
                  setPage(0);
                  setView(v);
                  setMode("list");
                }}
                className={`rounded-full px-3 py-1.5 text-xs font-bold ring-1 ${
                  mode === "list" && view === v ? "bg-[#3B241B] text-white ring-[#3B241B]" : "bg-white text-[#7A6254] ring-[#E7D3C2]"
                }`}
              >
                {t.views[v]}
              </button>
            ))}
          </div>
        )}
        {mode === "list" && state === "ok" && (
          <p className="mb-2 text-xs text-[#7A6254]">
            {t.count(businesses.length ? `${page * PAGE_SIZE + 1}-${page * PAGE_SIZE + businesses.length}` : 0, total)}
          </p>
        )}

        {state === "idle" && <p className="text-sm text-[#7A6254]">{t.hint}</p>}
        {state === "loading" && <p className="text-[#7A6254]">{t.loading}</p>}
        {state === "unauth" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="mb-4 text-[#3B241B]">{t.signInPrompt}</p>
            <a href={SIGN_IN_HREF("/businesses")} className="inline-block rounded-xl bg-[#FF6F61] px-4 py-3 font-bold text-white">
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
            <p className="text-[#3B241B]">{t.loadError}</p>
          </div>
        )}
        {state === "unavailable" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="text-[#7A6254]">{t.unavailable}</p>
          </div>
        )}
        {state === "ok" && businesses.length === 0 && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="text-[#7A6254]">{mode === "list" ? t.listEmpty : t.none}</p>
          </div>
        )}
        {state === "ok" && businesses.length > 0 && mode === "list" && <BusinessTable businesses={businesses} t={t} lang={lang} />}
        {state === "ok" && businesses.length > 0 && mode === "search" && (
          <ul className="space-y-4">
            {businesses.map((b) => (
              <BusinessCard key={b.id} business={b} t={t} lang={lang} />
            ))}
          </ul>
        )}
        {mode === "list" && state === "ok" && lastPage > 0 && (
          <div className="mt-4 flex justify-between">
            <button
              type="button"
              disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="rounded-xl bg-white px-4 py-2 text-sm font-bold text-[#7A6254] ring-1 ring-[#E7D3C2] disabled:opacity-40"
            >
              {t.prev}
            </button>
            <button
              type="button"
              disabled={page >= lastPage}
              onClick={() => setPage((p) => Math.min(lastPage, p + 1))}
              className="rounded-xl bg-white px-4 py-2 text-sm font-bold text-[#7A6254] ring-1 ring-[#E7D3C2] disabled:opacity-40"
            >
              {t.next}
            </button>
          </div>
        )}
        {mode === "search" && listReady && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setMode("list");
            }}
            className="mt-4 text-sm font-bold text-[#FF6F61]"
          >
            {t.clear}
          </button>
        )}
      </div>
    </div>
  );
}
