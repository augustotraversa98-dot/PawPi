import { useCallback, useEffect, useState } from "react";
import AdminConsoleNav, { SIGN_IN_HREF } from "@/components/admin/AdminConsoleNav";

// /overview — numbers only, from the admin-only GET /api/admin/overview (0167 app_admin_overview, SECURITY DEFINER with an
// app_is_admin() check). No list of people, no content. Empty states only: a zero is shown as 0, never as a sample value.

export const STRINGS = {
  en: {
    title: "Overview",
    subtitle: "Counts only. Updated each time the page loads.",
    newUsers: "New accounts",
    seenUsers: "Seen in the app",
    seenNote: "Opened the app with notifications on. PawPi records no other activity time.",
    posts: "Posts",
    openReports: "Open reports",
    pendingRequests: "Pending business requests",
    oldestOpen: "Oldest open report",
    h24: "24 h",
    d7: "7 days",
    d30: "30 days",
    total: "visible",
    today: "last 24 h",
    none: "none",
    ago: (text) => `${text} ago`,
    units: { m: "min", h: "h", d: "d" },
    refresh: "Refresh",
    loading: "Loading…",
    signInPrompt: "Please sign in to continue.",
    goToSignIn: "Go to sign in",
    noAccess: "You don't have access to the overview.",
    loadError: "Couldn't load the overview.",
    retry: "Retry",
    unavailable: "The overview is not set up on this server yet.",
    langToggle: "ES",
  },
  es: {
    title: "Resumen",
    subtitle: "Solo números. Se actualiza cada vez que se carga la página.",
    newUsers: "Cuentas nuevas",
    seenUsers: "Vistos en la app",
    seenNote: "Abrieron la app con las notificaciones activadas. PawPi no registra otra hora de actividad.",
    posts: "Publicaciones",
    openReports: "Reportes abiertos",
    pendingRequests: "Solicitudes de negocios pendientes",
    oldestOpen: "Reporte abierto más antiguo",
    h24: "24 h",
    d7: "7 días",
    d30: "30 días",
    total: "visibles",
    today: "últimas 24 h",
    none: "ninguno",
    ago: (text) => `hace ${text}`,
    units: { m: "min", h: "h", d: "d" },
    refresh: "Actualizar",
    loading: "Cargando…",
    signInPrompt: "Iniciá sesión para continuar.",
    goToSignIn: "Ir a iniciar sesión",
    noAccess: "No tenés acceso al resumen.",
    loadError: "No se pudo cargar el resumen.",
    retry: "Reintentar",
    unavailable: "El resumen todavía no está configurado en este servidor.",
    langToggle: "EN",
  },
};

function detectLang() {
  if (typeof navigator === "undefined") return "es";
  return (navigator.language || "es").toLowerCase().startsWith("en") ? "en" : "es";
}

// "3 h", "2 d", "15 min" since `iso`, or null.
export function ageText(iso, t, now = Date.now()) {
  if (!iso) return null;
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return null;
  const minutes = Math.max(0, Math.floor(ms / 60000));
  if (minutes < 60) return `${minutes} ${t.units.m}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} ${t.units.h}`;
  return `${Math.floor(hours / 24)} ${t.units.d}`;
}

function Tile({ label, value, detail }) {
  return (
    <div className="rounded-2xl bg-white p-5 shadow">
      <p className="text-xs font-bold uppercase tracking-wide text-[#7A6254]">{label}</p>
      <p className="mt-1 text-3xl font-bold text-[#3B241B]">{value}</p>
      {detail && <p className="mt-1 text-sm text-[#7A6254]">{detail}</p>}
    </div>
  );
}

export default function OverviewConsole() {
  const [lang, setLang] = useState(detectLang);
  const t = STRINGS[lang];
  const [state, setState] = useState("loading");
  const [data, setData] = useState(null);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await fetch("/api/admin/overview");
      if (res.status === 401) return setState("unauth");
      if (res.status === 403) return setState("forbidden");
      if (!res.ok) return setState("error");
      const body = await res.json().catch(() => ({}));
      if (body.unavailable) return setState("unavailable");
      setData(body);
      setState("ok");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const c = data?.counts ?? {};
  const oldest = ageText(data?.oldest_open_report_at, t);

  return (
    <div className="min-h-screen w-full bg-[#FFF7EF] p-4 sm:p-8">
      <div className="mx-auto w-full max-w-5xl">
        <AdminConsoleNav active="overview" lang={lang} />
        <header className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#3B241B]">{t.title}</h1>
            <p className="mt-1 text-sm text-[#7A6254]">{t.subtitle}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={load}
              className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-[#7A6254] ring-1 ring-[#E7D3C2]"
            >
              {t.refresh}
            </button>
            <button
              type="button"
              onClick={() => setLang((l) => (l === "en" ? "es" : "en"))}
              aria-label="Toggle language"
              className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-[#7A6254] ring-1 ring-[#E7D3C2]"
            >
              {t.langToggle}
            </button>
          </div>
        </header>

        {state === "loading" && <p className="text-[#7A6254]">{t.loading}</p>}
        {state === "unauth" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="mb-4 text-[#3B241B]">{t.signInPrompt}</p>
            <a href={SIGN_IN_HREF("/overview")} className="inline-block rounded-xl bg-[#FF6F61] px-4 py-3 font-bold text-white">
              {t.goToSignIn}
            </a>
          </div>
        )}
        {state === "forbidden" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="text-[#3B241B]">{t.noAccess}</p>
          </div>
        )}
        {state === "unavailable" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="text-[#7A6254]">{t.unavailable}</p>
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
        {state === "ok" && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Tile
              label={t.newUsers}
              value={c.new_users_24h}
              detail={`${t.h24} · ${t.d7}: ${c.new_users_7d} · ${t.d30}: ${c.new_users_30d}`}
            />
            <Tile label={t.seenUsers} value={c.seen_users_7d} detail={`${t.d7} · ${t.d30}: ${c.seen_users_30d}. ${t.seenNote}`} />
            <Tile label={t.posts} value={c.posts_total} detail={`${t.total} · ${t.today}: ${c.posts_24h}`} />
            <Tile label={t.openReports} value={c.open_reports} />
            <Tile label={t.oldestOpen} value={oldest ? t.ago(oldest) : t.none} />
            <Tile label={t.pendingRequests} value={c.pending_business_requests} />
          </div>
        )}
      </div>
    </div>
  );
}
