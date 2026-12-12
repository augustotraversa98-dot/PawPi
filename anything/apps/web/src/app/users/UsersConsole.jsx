import { useCallback, useEffect, useState } from "react";
import AdminConsoleNav, { SIGN_IN_HREF } from "@/components/admin/AdminConsoleNav";

// /users — on arrival, a list of accounts (newest, recently in the app, reported, banned, businesses & vets, admins; 0195
// app_admin_list_users), 50 a page; or find an account by handle (prefix), exact email or id (0167 app_admin_search_users).
// Metadata only: created, last seen in the app, role, admin, banned, reports against it, how many pets and posts.
// The email is only something you can search with: it is never shown. No names, content, pet details or health data.

const VIEWS = ["newest", "seen", "reported", "banned", "business", "admins"];

export const STRINGS = {
  en: {
    title: "Users",
    subtitle: "Account metadata only. Pick a list, or search by handle, exact email or account number.",
    search: "Search",
    placeholder: "@handle, email or number",
    handle: "Handle",
    id: "Account",
    created: "Created",
    lastSeen: "Last seen in the app",
    role: "Role",
    admin: "Admin",
    banned: "Banned",
    reports: "Reports against",
    pets: "Pets",
    posts: "Posts",
    views: { newest: "Newest", seen: "Recently in the app", reported: "Reported", banned: "Banned", business: "Businesses & vets", admins: "Admins" },
    count: (shown, total) => `${shown} of ${total} accounts`,
    prev: "Previous",
    next: "Next",
    clear: "Back to the list",
    yes: "yes",
    no: "no",
    never: "—",
    roles: { pet_owner: "Pet owner", vet: "Vet", business: "Business", shelter: "Shelter", admin: "Admin" },
    hint: "Type at least 2 characters.",
    loading: "Searching…",
    none: "No account matches.",
    signInPrompt: "Please sign in to continue.",
    goToSignIn: "Go to sign in",
    noAccess: "You don't have access to accounts.",
    loadError: "Couldn't search accounts.",
    unavailable: "Account search is not set up on this server yet.",
    langToggle: "ES",
  },
  es: {
    title: "Usuarios",
    subtitle: "Solo datos de la cuenta. Elegí una lista, o buscá por usuario, email exacto o número de cuenta.",
    search: "Buscar",
    placeholder: "@usuario, email o número",
    handle: "Usuario",
    id: "Cuenta",
    created: "Creada",
    lastSeen: "Última vez en la app",
    role: "Rol",
    admin: "Admin",
    banned: "Baneada",
    reports: "Reportes en contra",
    pets: "Mascotas",
    posts: "Posts",
    views: { newest: "Más nuevas", seen: "Usaron la app hace poco", reported: "Reportadas", banned: "Baneadas", business: "Negocios y vets", admins: "Admins" },
    count: (shown, total) => `${shown} de ${total} cuentas`,
    prev: "Anterior",
    next: "Siguiente",
    clear: "Volver a la lista",
    yes: "sí",
    no: "no",
    never: "—",
    roles: { pet_owner: "Dueño/a de mascota", vet: "Veterinario/a", business: "Negocio", shelter: "Refugio", admin: "Admin" },
    hint: "Escribí al menos 2 caracteres.",
    loading: "Buscando…",
    none: "Ninguna cuenta coincide.",
    signInPrompt: "Iniciá sesión para continuar.",
    goToSignIn: "Ir a iniciar sesión",
    noAccess: "No tenés acceso a las cuentas.",
    loadError: "No se pudieron buscar cuentas.",
    unavailable: "La búsqueda de cuentas todavía no está configurada en este servidor.",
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

export default function UsersConsole() {
  const [lang, setLang] = useState(detectLang);
  const t = STRINGS[lang];
  const [query, setQuery] = useState("");
  // 'idle' | 'loading' | 'ok' | 'unauth' | 'forbidden' | 'error' | 'unavailable'
  const [state, setState] = useState("loading");
  const [users, setUsers] = useState([]);
  // mode: 'list' (the arrival list, by view) or 'search'. listReady: false when the server has no list yet (before 0195).
  const [mode, setMode] = useState("list");
  const [listReady, setListReady] = useState(true);
  const [view, setView] = useState("newest");
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);

  const fetchUsers = useCallback(async (url, onBody) => {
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
      fetchUsers(`/api/admin/users?view=${v}&page=${p}`, (body) => {
        if (body.unavailable) {
          setListReady(false);
          setUsers([]);
          return setState("idle");
        }
        setUsers(Array.isArray(body.users) ? body.users : []);
        setTotal(Number(body.total) || 0);
        setState("ok");
      }),
    [fetchUsers],
  );

  useEffect(() => {
    if (mode === "list") loadList(view, page);
  }, [mode, view, page, loadList]);

  const search = useCallback(
    async (q) => {
      if (q.trim().length < 2) {
        if (q.trim().length === 0 && listReady) return setMode("list");
        setMode("search");
        setUsers([]);
        return setState("idle");
      }
      setMode("search");
      // The query may be an email: it goes in the query string of a same-origin request to the admin host only, and the
      // server never logs it.
      await fetchUsers(`/api/admin/users?q=${encodeURIComponent(q.trim())}`, (body) => {
        if (body.unavailable) return setState("unavailable");
        setUsers(Array.isArray(body.users) ? body.users : []);
        setState("ok");
      });
    },
    [fetchUsers, listReady],
  );

  const pageSize = 50;
  const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1);

  return (
    <div className="min-h-screen w-full bg-[#FFF7EF] p-4 sm:p-8">
      <div className="mx-auto w-full max-w-5xl">
        <AdminConsoleNav active="users" lang={lang} />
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
            maxLength={320}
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
          <p className="mb-2 text-xs text-[#7A6254]">{t.count(users.length ? `${page * pageSize + 1}-${page * pageSize + users.length}` : 0, total)}</p>
        )}

        {state === "idle" && <p className="text-sm text-[#7A6254]">{t.hint}</p>}
        {state === "loading" && <p className="text-[#7A6254]">{t.loading}</p>}
        {state === "unauth" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="mb-4 text-[#3B241B]">{t.signInPrompt}</p>
            <a href={SIGN_IN_HREF("/users")} className="inline-block rounded-xl bg-[#FF6F61] px-4 py-3 font-bold text-white">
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
        {state === "ok" && users.length === 0 && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="text-[#7A6254]">{t.none}</p>
          </div>
        )}
        {state === "ok" && users.length > 0 && (
          <div className="overflow-x-auto rounded-2xl bg-white shadow">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-[#7A6254]">
                <tr>
                  <th className="px-4 py-3">{t.handle}</th>
                  <th className="px-4 py-3">{t.id}</th>
                  <th className="px-4 py-3">{t.created}</th>
                  <th className="px-4 py-3">{t.lastSeen}</th>
                  <th className="px-4 py-3">{t.role}</th>
                  <th className="px-4 py-3">{t.admin}</th>
                  <th className="px-4 py-3">{t.banned}</th>
                  <th className="px-4 py-3">{t.reports}</th>
                  {mode === "list" && <th className="px-4 py-3">{t.pets}</th>}
                  {mode === "list" && <th className="px-4 py-3">{t.posts}</th>}
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-t border-[#FFF1E2] text-[#3B241B]">
                    <td className="px-4 py-2">{u.username ? `@${u.username}` : t.never}</td>
                    <td className="px-4 py-2">#{u.id}</td>
                    <td className="whitespace-nowrap px-4 py-2">{fmtDate(u.created_at, lang) ?? t.never}</td>
                    <td className="whitespace-nowrap px-4 py-2">{fmtDate(u.last_seen_at, lang) ?? t.never}</td>
                    <td className="px-4 py-2">{t.roles[u.role] ?? u.role}</td>
                    <td className="px-4 py-2">{u.is_admin ? t.yes : t.no}</td>
                    <td className="whitespace-nowrap px-4 py-2">{u.banned_at ? fmtDate(u.banned_at, lang) : t.no}</td>
                    <td className="px-4 py-2">{u.reports_against}</td>
                    {mode === "list" && <td className="px-4 py-2">{u.pets}</td>}
                    {mode === "list" && <td className="px-4 py-2">{u.posts}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
