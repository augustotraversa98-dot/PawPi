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
    byType: "Pets by type",
    byTypeNote: "Real accounts only (demo accounts left out). Posts are the last 30 days.",
    byTypeCols: { type: "Type", pets: "Pets", owners: "Owners", newPets: "New (30 days)", posts: "Posts (30 days)", routines: "Active routines" },
    byTypeEmpty: "No pets yet.",
    species: { dog: "Dogs", cat: "Cats", bird: "Birds", horse: "Horses", reptile: "Reptiles", small_mammal: "Small pets", fish: "Fish", other: "Other" },
    voiceTitle: "Voice & privacy",
    voiceNote: "Counts only, from an anonymous daily meter: no account, audio or transcript is kept for anyone. Voice works for everyone, whatever their sharing choice.",
    voiceUnavailable: "The voice meter is not set up on this server yet (migration 0190).",
    voiceProvider: "Voice provider",
    voiceProviderNone: "none set: phones use their own dictation",
    takesToday: "Voice takes today",
    takesMonth: "Voice takes this month",
    minutesMonth: "Audio minutes this month",
    failedNote: (n) => `${n} failed`,
    d7Takes: (n) => `7 days: ${n}`,
    d30Takes: (n) => `30 days: ${n}`,
    creditTitle: "AssemblyAI credit this month",
    creditUsed: (used, total) => `$${used} of $${total}`,
    creditDetail: (pct, hours) => `${pct}% used · about ${hours} hours of audio left this month`,
    creditUntil: (d) => `Credits until ${d}`,
    creditEstimate: "PawPi's own estimate from the meter. The AssemblyAI dashboard is the bill.",
    byProvider: "This month by provider",
    byProviderCols: { provider: "Provider", takes: "Takes", failed: "Failed", minutes: "Minutes" },
    sharingTitle: "Anonymous insights sharing",
    sharingOn: "Sharing on",
    sharingOff: "Turned it off",
    sharingChanged: (n) => `${n} changed their choice in the last 30 days`,
    sharingUnavailable: "Sharing counts are not set up on this server yet (migration 0190).",
    providers: { assemblyai: "AssemblyAI", deepgram: "Deepgram", elevenlabs: "ElevenLabs" },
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
    byType: "Mascotas por tipo",
    byTypeNote: "Solo cuentas reales (sin cuentas demo). Las publicaciones son de los últimos 30 días.",
    byTypeCols: { type: "Tipo", pets: "Mascotas", owners: "Dueños", newPets: "Nuevas (30 días)", posts: "Publicaciones (30 días)", routines: "Rutinas activas" },
    byTypeEmpty: "Todavía no hay mascotas.",
    species: { dog: "Perros", cat: "Gatos", bird: "Aves", horse: "Caballos", reptile: "Reptiles", small_mammal: "Mascotas pequeñas", fish: "Peces", other: "Otras" },
    voiceTitle: "Voz y privacidad",
    voiceNote: "Solo números, de un contador diario anónimo: no se guarda ninguna cuenta, audio ni transcripción de nadie. La voz funciona para todos, compartan o no.",
    voiceUnavailable: "El contador de voz todavía no está configurado en este servidor (migración 0190).",
    voiceProvider: "Proveedor de voz",
    voiceProviderNone: "ninguno: los teléfonos usan su propio dictado",
    takesToday: "Grabaciones de voz hoy",
    takesMonth: "Grabaciones de voz este mes",
    minutesMonth: "Minutos de audio este mes",
    failedNote: (n) => `${n} fallidas`,
    d7Takes: (n) => `7 días: ${n}`,
    d30Takes: (n) => `30 días: ${n}`,
    creditTitle: "Crédito de AssemblyAI este mes",
    creditUsed: (used, total) => `US$${used} de US$${total}`,
    creditDetail: (pct, hours) => `${pct}% usado · quedan unas ${hours} horas de audio este mes`,
    creditUntil: (d) => `Créditos hasta el ${d}`,
    creditEstimate: "Estimación propia de PawPi según el contador. La factura es la del panel de AssemblyAI.",
    byProvider: "Este mes por proveedor",
    byProviderCols: { provider: "Proveedor", takes: "Grabaciones", failed: "Fallidas", minutes: "Minutos" },
    sharingTitle: "Estadísticas anónimas",
    sharingOn: "Comparten",
    sharingOff: "Lo desactivaron",
    sharingChanged: (n) => `${n} cambiaron su elección en los últimos 30 días`,
    sharingUnavailable: "Los números de esta opción todavía no están configurados en este servidor (migración 0190).",
    providers: { assemblyai: "AssemblyAI", deepgram: "Deepgram", elevenlabs: "ElevenLabs" },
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

// Pets by type (0178 app_admin_pets_by_species). Loads on its own, so it shows even while the main overview is not set up.
export function SpeciesTable({ rows, t }) {
  return (
    <section className="mt-6 rounded-2xl bg-white p-5 shadow" aria-label={t.byType}>
      <h2 className="text-lg font-bold text-[#3B241B]">{t.byType}</h2>
      <p className="mb-3 text-sm text-[#7A6254]">{t.byTypeNote}</p>
      {rows.length === 0 ? (
        <p className="text-[#7A6254]">{t.byTypeEmpty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wide text-[#7A6254]">
                <th className="py-2 pr-4">{t.byTypeCols.type}</th>
                <th className="py-2 pr-4 text-right">{t.byTypeCols.pets}</th>
                <th className="py-2 pr-4 text-right">{t.byTypeCols.owners}</th>
                <th className="py-2 pr-4 text-right">{t.byTypeCols.newPets}</th>
                <th className="py-2 pr-4 text-right">{t.byTypeCols.posts}</th>
                <th className="py-2 text-right">{t.byTypeCols.routines}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.species} className="border-t border-[#F5EDE4] text-[#3B241B]">
                  <td className="py-2 pr-4 font-bold">{t.species[r.species] ?? r.species}</td>
                  <td className="py-2 pr-4 text-right">{r.pets}</td>
                  <td className="py-2 pr-4 text-right">{r.owners}</td>
                  <td className="py-2 pr-4 text-right">{r.new_pets_30d}</td>
                  <td className="py-2 pr-4 text-right">{r.posts_30d}</td>
                  <td className="py-2 text-right">{r.active_routines}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// Voice & privacy (0190: anonymous voice meter + insights sharing counts). Loads on its own, like Pets by type.
export function VoicePanel({ data, t }) {
  const v = data.voice;
  const c = data.credits;
  const ins = data.insights;
  const providerName = (p) => t.providers[p] ?? p;
  const currentProvider = v?.provider ?? data.provider ?? null;
  return (
    <section className="mt-6 rounded-2xl bg-white p-5 shadow" aria-label={t.voiceTitle}>
      <h2 className="text-lg font-bold text-[#3B241B]">{t.voiceTitle}</h2>
      <p className="mb-4 text-sm text-[#7A6254]">{t.voiceNote}</p>
      <p className="mb-4 text-sm text-[#3B241B]">
        <span className="font-bold">{t.voiceProvider}: </span>
        {currentProvider ? providerName(currentProvider) : t.voiceProviderNone}
      </p>
      {data.voiceUnavailable || !v ? (
        <p className="text-[#7A6254]">{t.voiceUnavailable}</p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Tile label={t.takesToday} value={v.today.takes} detail={`${t.failedNote(v.today.failed)} · ${t.d7Takes(v.d7.takes)}`} />
            <Tile label={t.takesMonth} value={v.month.takes} detail={`${t.failedNote(v.month.failed)} · ${t.d30Takes(v.d30.takes)}`} />
            <Tile label={t.minutesMonth} value={v.month.minutes} />
          </div>
          {c && (
            <div className="mt-4 rounded-2xl bg-[#FFF7EF] p-5" data-testid="voice-credit">
              <p className="text-xs font-bold uppercase tracking-wide text-[#7A6254]">{t.creditTitle}</p>
              <p className="mt-1 text-2xl font-bold text-[#3B241B]">{t.creditUsed(c.usedUsd, c.monthlyUsd)}</p>
              <div
                className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#E7D3C2]"
                role="progressbar"
                aria-label={t.creditTitle}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, c.percent)}
              >
                <div className="h-full rounded-full bg-[#FF6F61]" style={{ width: `${Math.min(100, c.percent)}%` }} />
              </div>
              <p className="mt-2 text-sm text-[#7A6254]">{t.creditDetail(c.percent, c.hoursLeft ?? "—")}</p>
              {c.until && <p className="text-sm text-[#7A6254]">{t.creditUntil(c.until)}</p>}
              <p className="mt-1 text-xs text-[#7A6254]">{t.creditEstimate}</p>
            </div>
          )}
          {v.byProvider.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <p className="mb-2 text-sm font-bold text-[#3B241B]">{t.byProvider}</p>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase tracking-wide text-[#7A6254]">
                    <th className="py-2 pr-4">{t.byProviderCols.provider}</th>
                    <th className="py-2 pr-4 text-right">{t.byProviderCols.takes}</th>
                    <th className="py-2 pr-4 text-right">{t.byProviderCols.failed}</th>
                    <th className="py-2 text-right">{t.byProviderCols.minutes}</th>
                  </tr>
                </thead>
                <tbody>
                  {v.byProvider.map((p) => (
                    <tr key={p.provider} className="border-t border-[#F5EDE4] text-[#3B241B]">
                      <td className="py-2 pr-4 font-bold">{providerName(p.provider)}</td>
                      <td className="py-2 pr-4 text-right">{p.takes}</td>
                      <td className="py-2 pr-4 text-right">{p.failed}</td>
                      <td className="py-2 text-right">{p.minutes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <h3 className="mt-6 text-base font-bold text-[#3B241B]">{t.sharingTitle}</h3>
      {data.insightsUnavailable || !ins ? (
        <p className="mt-1 text-[#7A6254]">{t.sharingUnavailable}</p>
      ) : (
        <>
          <div className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Tile label={t.sharingOn} value={ins.sharingOn} />
            <Tile label={t.sharingOff} value={ins.sharingOff} />
          </div>
          <p className="mt-2 text-sm text-[#7A6254]">{t.sharingChanged(ins.changed30d)}</p>
        </>
      )}
    </section>
  );
}

export default function OverviewConsole() {
  const [lang, setLang] = useState(detectLang);
  const t = STRINGS[lang];
  const [state, setState] = useState("loading");
  const [data, setData] = useState(null);
  const [speciesRows, setSpeciesRows] = useState(null);
  const [voiceData, setVoiceData] = useState(null);

  const loadVoice = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/voice-usage");
      if (!res.ok) return setVoiceData(null);
      const body = await res.json().catch(() => null);
      setVoiceData(body && typeof body === "object" && "voice" in body ? body : null);
    } catch {
      setVoiceData(null);
    }
  }, []);

  const loadSpecies = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/species");
      if (!res.ok) return setSpeciesRows(null);
      const body = await res.json().catch(() => ({}));
      setSpeciesRows(Array.isArray(body.species) ? body.species : null);
    } catch {
      setSpeciesRows(null);
    }
  }, []);

  const load = useCallback(async () => {
    loadSpecies();
    loadVoice();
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
  }, [loadSpecies, loadVoice]);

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
        {speciesRows && <SpeciesTable rows={speciesRows} t={t} />}
        {voiceData && <VoicePanel data={voiceData} t={t} />}
      </div>
    </div>
  );
}
