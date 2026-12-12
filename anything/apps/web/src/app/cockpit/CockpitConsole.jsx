import { useCallback, useEffect, useState } from "react";
import AdminConsoleNav, { SIGN_IN_HREF } from "@/components/admin/AdminConsoleNav";

// /cockpit — one page with the headline numbers of every tool PawPi runs on, so a daily check needs no other login:
// is PawPi up (server, database, Grafana alerts, Cloudflare), PawPi's own numbers, app usage and Claude cost (PostHog),
// and a link to open each tool for the detail. Outside tools are read server-side by GET /api/admin/cockpit
// (utils/cockpit.js); PawPi's own numbers reuse /api/admin/overview and /api/admin/voice-usage. A tool without its
// read-only key shows "not connected" and its link. No sample numbers: a zero is a zero.

export const STRINGS = {
  en: {
    title: "Cockpit",
    subtitle: "Every tool in one place. Open a tool only when you need the detail.",
    refresh: "Refresh",
    loading: "Loading…",
    signInPrompt: "Please sign in to continue.",
    goToSignIn: "Go to sign in",
    noAccess: "You don't have access to the cockpit.",
    loadError: "Couldn't load the cockpit.",
    retry: "Retry",
    readAt: (time) => `Tools read at ${time}. They refresh every 5 minutes.`,
    healthTitle: "Is PawPi up?",
    server: "Server",
    serverUp: "Up",
    serverDetail: (version, env, since) => [version && `Version ${version}`, env, since && `up for ${since}`].filter(Boolean).join(" · "),
    database: "Database",
    dbOk: "OK",
    dbDown: "Not answering",
    dbDetail: (ms) => `Answered in ${ms} ms`,
    alerts: "Grafana alerts",
    alertsQuiet: "All quiet",
    alertsFiring: (n) => `${n} firing`,
    alertsDetail: (pending, total) => `${pending} pending · ${total} rules`,
    edge: "Cloudflare, 24 h",
    edgeDetail: (cached, threats) => `${cached}% from cache · ${threats} threats blocked`,
    edgeErrors: (pct, n) => `${pct}% server errors (${n})`,
    requests: (n) => `${n} requests`,
    attentionTitle: "Alerts that need you",
    states: { firing: "Firing", pending: "Pending" },
    pawpiTitle: "PawPi today",
    newAccounts: "New accounts",
    newAccountsDetail: (d7, d30) => `24 h · 7 days: ${d7} · 30 days: ${d30}`,
    openReports: "Open reports",
    pendingRequests: "Pending business requests",
    voiceCredit: "AssemblyAI credit this month",
    voiceCreditDetail: (pct, hours) => `${pct}% used · about ${hours} h of audio left`,
    usageTitle: "App usage",
    usageNote: "Anonymous installs from the app's telemetry in PostHog (no account).",
    activeToday: "Active installs, 24 h",
    active7: "Active installs, 7 days",
    active30: "Active installs, 30 days",
    sessions7: (n) => `${n} sessions in 7 days`,
    languagesTitle: "Language, last 7 days",
    activationTitle: "Activation, last 30 days",
    activationNote: "Installs that reached each step, against the welcome screen.",
    steps: {
      welcome_view: "Welcome screen",
      signup_or_oauth_start: "Started sign-up",
      auth_done: "Signed in",
      onboarding_photo: "Pet photo",
      onboarding_dog_details: "Pet details",
      onboarding_done: "Onboarding done",
      first_post: "First post",
      first_health_log: "First health log",
    },
    claudeTitle: "Claude",
    claudeNote: "From the server's call metadata in PostHog: model, tokens, time. No prompts or answers.",
    costToday: "Spend, 24 h",
    cost7: "Spend, 7 days",
    costMonth: "Spend this month",
    calls: (n) => `${n} calls`,
    latency: "Slowest 5% of calls",
    latencyValue: (s) => `${s} s`,
    errors7: (n) => `${n} failed in 7 days`,
    featuresTitle: "By feature, 7 days",
    featureCols: { feature: "Feature", calls: "Calls", cost: "Spend", p95: "Slowest 5%", errors: "Failed" },
    noData: "Nothing recorded yet.",
    notConnected: "Not connected",
    notConnectedHint: (vars) => `Add ${vars} on Railway to show it here (docs/admin-cockpit.md).`,
    toolErrors: {
      unauthorized: "The key was refused. Check it on Railway.",
      timeout: "The tool didn't answer in time.",
      rate_limited: "The tool asked us to slow down. Try again in a few minutes.",
      default: "Couldn't read the tool right now.",
    },
    linksTitle: "Open a tool",
    open: "Open",
    connected: "Connected",
    tools: {
      posthog: "PostHog: PawPi core",
      grafana: "Grafana",
      railway: "Railway",
      cloudflare: "Cloudflare",
      anthropic: "Claude Console",
      supabase: "Supabase",
      assemblyai: "AssemblyAI",
      github: "GitHub Actions",
      appStore: "App Store Connect",
      playConsole: "Google Play Console",
      mercadopago: "Mercado Pago",
    },
    units: { m: "min", h: "h", d: "d" },
    langToggle: "ES",
  },
  es: {
    title: "Tablero",
    subtitle: "Todas las herramientas en un lugar. Entrá a cada una solo cuando necesites el detalle.",
    refresh: "Actualizar",
    loading: "Cargando…",
    signInPrompt: "Iniciá sesión para continuar.",
    goToSignIn: "Ir a iniciar sesión",
    noAccess: "No tenés acceso al tablero.",
    loadError: "No se pudo cargar el tablero.",
    retry: "Reintentar",
    readAt: (time) => `Herramientas leídas a las ${time}. Se actualizan cada 5 minutos.`,
    healthTitle: "¿PawPi está funcionando?",
    server: "Servidor",
    serverUp: "Funcionando",
    serverDetail: (version, env, since) => [version && `Versión ${version}`, env, since && `hace ${since} sin reiniciar`].filter(Boolean).join(" · "),
    database: "Base de datos",
    dbOk: "OK",
    dbDown: "No responde",
    dbDetail: (ms) => `Respondió en ${ms} ms`,
    alerts: "Alertas de Grafana",
    alertsQuiet: "Todo tranquilo",
    alertsFiring: (n) => `${n} activas`,
    alertsDetail: (pending, total) => `${pending} pendientes · ${total} reglas`,
    edge: "Cloudflare, 24 h",
    edgeDetail: (cached, threats) => `${cached}% desde caché · ${threats} amenazas bloqueadas`,
    edgeErrors: (pct, n) => `${pct}% errores del servidor (${n})`,
    requests: (n) => `${n} pedidos`,
    attentionTitle: "Alertas que te necesitan",
    states: { firing: "Activa", pending: "Pendiente" },
    pawpiTitle: "PawPi hoy",
    newAccounts: "Cuentas nuevas",
    newAccountsDetail: (d7, d30) => `24 h · 7 días: ${d7} · 30 días: ${d30}`,
    openReports: "Reportes abiertos",
    pendingRequests: "Solicitudes de negocios pendientes",
    voiceCredit: "Crédito de AssemblyAI este mes",
    voiceCreditDetail: (pct, hours) => `${pct}% usado · quedan unas ${hours} h de audio`,
    usageTitle: "Uso de la app",
    usageNote: "Instalaciones anónimas, de la telemetría de la app en PostHog (sin cuenta).",
    activeToday: "Instalaciones activas, 24 h",
    active7: "Instalaciones activas, 7 días",
    active30: "Instalaciones activas, 30 días",
    sessions7: (n) => `${n} sesiones en 7 días`,
    languagesTitle: "Idioma, últimos 7 días",
    activationTitle: "Activación, últimos 30 días",
    activationNote: "Instalaciones que llegaron a cada paso, contra la pantalla de bienvenida.",
    steps: {
      welcome_view: "Pantalla de bienvenida",
      signup_or_oauth_start: "Empezó el registro",
      auth_done: "Inició sesión",
      onboarding_photo: "Foto de la mascota",
      onboarding_dog_details: "Datos de la mascota",
      onboarding_done: "Terminó el onboarding",
      first_post: "Primer post",
      first_health_log: "Primer registro de salud",
    },
    claudeTitle: "Claude",
    claudeNote: "De los metadatos de cada llamada del servidor en PostHog: modelo, tokens, tiempo. Sin prompts ni respuestas.",
    costToday: "Gasto, 24 h",
    cost7: "Gasto, 7 días",
    costMonth: "Gasto este mes",
    calls: (n) => `${n} llamadas`,
    latency: "El 5% más lento",
    latencyValue: (s) => `${s} s`,
    errors7: (n) => `${n} fallidas en 7 días`,
    featuresTitle: "Por función, 7 días",
    featureCols: { feature: "Función", calls: "Llamadas", cost: "Gasto", p95: "5% más lento", errors: "Fallidas" },
    noData: "Todavía no hay nada registrado.",
    notConnected: "Sin conectar",
    notConnectedHint: (vars) => `Agregá ${vars} en Railway para verlo acá (docs/admin-cockpit.md).`,
    toolErrors: {
      unauthorized: "La clave fue rechazada. Revisala en Railway.",
      timeout: "La herramienta no respondió a tiempo.",
      rate_limited: "La herramienta pidió que esperemos. Probá de nuevo en unos minutos.",
      default: "No se pudo leer la herramienta ahora.",
    },
    linksTitle: "Abrir una herramienta",
    open: "Abrir",
    connected: "Conectada",
    tools: {
      posthog: "PostHog: PawPi core",
      grafana: "Grafana",
      railway: "Railway",
      cloudflare: "Cloudflare",
      anthropic: "Consola de Claude",
      supabase: "Supabase",
      assemblyai: "AssemblyAI",
      github: "GitHub Actions",
      appStore: "App Store Connect",
      playConsole: "Google Play Console",
      mercadopago: "Mercado Pago",
    },
    units: { m: "min", h: "h", d: "d" },
    langToggle: "EN",
  },
};

// The env vars each tool needs, for the "not connected" hint (names only, never values).
export const TOOL_VARS = {
  posthog: "POSTHOG_PERSONAL_API_KEY",
  grafana: "GRAFANA_READ_TOKEN + GRAFANA_URL",
  cloudflare: "CLOUDFLARE_ANALYTICS_TOKEN + CLOUDFLARE_ZONE_ID",
};

function detectLang() {
  if (typeof navigator === "undefined") return "es";
  return (navigator.language || "es").toLowerCase().startsWith("en") ? "en" : "es";
}

export function sinceText(iso, t, now = Date.now()) {
  if (!iso) return null;
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return null;
  const minutes = Math.max(0, Math.floor(ms / 60000));
  if (minutes < 60) return `${minutes} ${t.units.m}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} ${t.units.h}`;
  return `${Math.floor(hours / 24)} ${t.units.d}`;
}

export const usd = (v) => `US$${Number(v || 0).toFixed(2)}`;
const fmt = (n) => Number(n || 0).toLocaleString("en-US");

function Tile({ label, value, detail, tone }) {
  const color = tone === "bad" ? "text-[#FF6F61]" : tone === "good" ? "text-[#3B241B]" : "text-[#3B241B]";
  return (
    <div className="rounded-2xl bg-white p-5 shadow">
      <p className="text-xs font-bold uppercase tracking-wide text-[#7A6254]">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${color}`}>{value}</p>
      {detail && <p className="mt-1 text-sm text-[#7A6254]">{detail}</p>}
    </div>
  );
}

function Section({ title, note, link, t, children }) {
  return (
    <section className="mb-6" aria-label={title}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#3B241B]">{title}</h2>
          {note && <p className="text-sm text-[#7A6254]">{note}</p>}
        </div>
        {link && (
          <a href={link} target="_blank" rel="noopener noreferrer" className="shrink-0 text-sm font-bold text-[#FF6F61]">
            {t.open} ↗
          </a>
        )}
      </div>
      {children}
    </section>
  );
}

// "Not connected" / error / null (= read fine) for one outside tool.
export function ToolStatus({ tool, data, t }) {
  if (!data) return null;
  if (!data.configured) {
    return (
      <div className="rounded-2xl bg-white p-5 shadow" data-testid={`not-connected-${tool}`}>
        <p className="font-bold text-[#3B241B]">{t.notConnected}</p>
        <p className="mt-1 text-sm text-[#7A6254]">{t.notConnectedHint(TOOL_VARS[tool])}</p>
      </div>
    );
  }
  if (data.error) {
    return (
      <div className="rounded-2xl bg-white p-5 shadow" data-testid={`tool-error-${tool}`}>
        <p className="text-sm text-[#FF6F61]">{t.toolErrors[data.error] ?? t.toolErrors.default}</p>
      </div>
    );
  }
  return null;
}

const ok = (d) => d && d.configured && !d.error;

function Bars({ rows, t }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div>
      {rows.map((r) => (
        <div key={r.key} className="mb-2">
          <div className="flex justify-between text-sm text-[#3B241B]">
            <span>{r.label}</span>
            <span>{r.detail ?? fmt(r.value)}</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-[#F5EDE4]">
            <div className="h-full rounded-full bg-[#FF6F61]" style={{ width: `${Math.round((r.value / max) * 100)}%` }} />
          </div>
        </div>
      ))}
      {rows.length === 0 && <p className="text-sm text-[#7A6254]">{t.noData}</p>}
    </div>
  );
}

export function HealthSection({ data, t }) {
  const s = data.server;
  const g = data.grafana;
  const cf = data.cloudflare;
  return (
    <Section title={t.healthTitle} t={t}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label={t.server} value={t.serverUp} tone="good" detail={t.serverDetail(s?.version, s?.environment, sinceText(s?.startedAt, t))} />
        <Tile
          label={t.database}
          value={s?.db?.ok ? t.dbOk : t.dbDown}
          tone={s?.db?.ok ? "good" : "bad"}
          detail={s?.db?.ok ? t.dbDetail(s.db.ms) : null}
        />
        {ok(g) ? (
          <Tile
            label={t.alerts}
            value={g.alerts.firing > 0 ? t.alertsFiring(g.alerts.firing) : t.alertsQuiet}
            tone={g.alerts.firing > 0 ? "bad" : "good"}
            detail={t.alertsDetail(g.alerts.pending, g.alerts.total)}
          />
        ) : (
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-wide text-[#7A6254]">{t.alerts}</p>
            <ToolStatus tool="grafana" data={g} t={t} />
          </div>
        )}
        {ok(cf) ? (
          <Tile
            label={t.edge}
            value={t.requests(fmt(cf.requests24h))}
            tone={cf.errors5xxPercent >= 1 ? "bad" : undefined}
            detail={`${t.edgeErrors(cf.errors5xxPercent, fmt(cf.errors5xx24h))} · ${t.edgeDetail(cf.cachedPercent, fmt(cf.threats24h))}`}
          />
        ) : (
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-wide text-[#7A6254]">{t.edge}</p>
            <ToolStatus tool="cloudflare" data={cf} t={t} />
          </div>
        )}
      </div>
      {ok(g) && g.attention.length > 0 && (
        <div className="mt-4 rounded-2xl bg-white p-5 shadow" data-testid="grafana-attention">
          <p className="mb-2 text-sm font-bold text-[#3B241B]">{t.attentionTitle}</p>
          <ul className="text-sm text-[#3B241B]">
            {g.attention.map((a) => (
              <li key={`${a.state}-${a.name}`} className="flex justify-between border-t border-[#F5EDE4] py-2 first:border-t-0">
                <span>{a.name}</span>
                <span className={a.state === "firing" ? "font-bold text-[#FF6F61]" : "text-[#7A6254]"}>
                  {t.states[a.state]}
                  {a.severity ? ` · ${a.severity}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

export function PawpiSection({ overview, voice, t }) {
  if (!overview && !voice?.credits) return null;
  const c = overview?.counts ?? {};
  const credit = voice?.credits;
  return (
    <Section title={t.pawpiTitle} t={t}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {overview && (
          <>
            <Tile label={t.newAccounts} value={fmt(c.new_users_24h)} detail={t.newAccountsDetail(fmt(c.new_users_7d), fmt(c.new_users_30d))} />
            <Tile label={t.openReports} value={fmt(c.open_reports)} tone={c.open_reports > 0 ? "bad" : undefined} />
            <Tile label={t.pendingRequests} value={fmt(c.pending_business_requests)} />
          </>
        )}
        {credit && (
          <Tile label={t.voiceCredit} value={`${usd(credit.usedUsd)} / ${usd(credit.monthlyUsd)}`} detail={t.voiceCreditDetail(credit.percent, credit.hoursLeft ?? "—")} />
        )}
      </div>
    </Section>
  );
}

export function UsageSection({ ph, t }) {
  return (
    <Section title={t.usageTitle} note={t.usageNote} link={ph?.link} t={t}>
      {!ok(ph) ? (
        <ToolStatus tool="posthog" data={ph} t={t} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Tile label={t.activeToday} value={fmt(ph.installs.d1)} />
            <Tile label={t.active7} value={fmt(ph.installs.d7)} detail={t.sessions7(fmt(ph.installs.sessions7d))} />
            <Tile label={t.active30} value={fmt(ph.installs.d30)} />
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-2xl bg-white p-5 shadow">
              <p className="mb-3 text-sm font-bold text-[#3B241B]">{t.languagesTitle}</p>
              <Bars t={t} rows={ph.languages.map((l) => ({ key: l.lang, label: l.lang.toUpperCase(), value: l.installs }))} />
            </div>
            <div className="rounded-2xl bg-white p-5 shadow">
              <p className="text-sm font-bold text-[#3B241B]">{t.activationTitle}</p>
              <p className="mb-3 text-xs text-[#7A6254]">{t.activationNote}</p>
              <Bars
                t={t}
                rows={
                  ph.activation[0]?.installs > 0
                    ? ph.activation.map((s) => ({
                        key: s.step,
                        label: t.steps[s.step] ?? s.step,
                        value: s.installs,
                        detail: `${fmt(s.installs)} · ${s.percent}%`,
                      }))
                    : []
                }
              />
            </div>
          </div>
        </>
      )}
    </Section>
  );
}

export function ClaudeSection({ ph, t }) {
  const c = ph?.claude;
  return (
    <Section title={t.claudeTitle} note={t.claudeNote} t={t}>
      {!ok(ph) ? (
        <ToolStatus tool="posthog" data={ph} t={t} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label={t.costToday} value={usd(c.cost24hUsd)} detail={t.calls(fmt(c.calls24h))} />
            <Tile label={t.cost7} value={usd(c.cost7dUsd)} detail={t.calls(fmt(c.calls7d))} />
            <Tile label={t.costMonth} value={usd(c.costMonthUsd)} />
            <Tile
              label={t.latency}
              value={c.p95LatencyS === null ? "—" : t.latencyValue(c.p95LatencyS)}
              tone={c.errors7d > 0 ? "bad" : undefined}
              detail={t.errors7(fmt(c.errors7d))}
            />
          </div>
          {c.byFeature.length > 0 && (
            <div className="mt-4 overflow-x-auto rounded-2xl bg-white p-5 shadow">
              <p className="mb-2 text-sm font-bold text-[#3B241B]">{t.featuresTitle}</p>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase tracking-wide text-[#7A6254]">
                    <th className="py-2 pr-4">{t.featureCols.feature}</th>
                    <th className="py-2 pr-4 text-right">{t.featureCols.calls}</th>
                    <th className="py-2 pr-4 text-right">{t.featureCols.cost}</th>
                    <th className="py-2 pr-4 text-right">{t.featureCols.p95}</th>
                    <th className="py-2 text-right">{t.featureCols.errors}</th>
                  </tr>
                </thead>
                <tbody>
                  {c.byFeature.map((f) => (
                    <tr key={f.feature} className="border-t border-[#F5EDE4] text-[#3B241B]">
                      <td className="py-2 pr-4 font-bold">{f.feature.replace(/_/g, " ")}</td>
                      <td className="py-2 pr-4 text-right">{fmt(f.calls)}</td>
                      <td className="py-2 pr-4 text-right">{usd(f.costUsd)}</td>
                      <td className="py-2 pr-4 text-right">{f.p95LatencyS === null ? "—" : t.latencyValue(f.p95LatencyS)}</td>
                      <td className="py-2 text-right">{fmt(f.errors)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {c.calls7d === 0 && <p className="mt-2 text-sm text-[#7A6254]">{t.noData}</p>}
        </>
      )}
    </Section>
  );
}

export function LinksSection({ data, t }) {
  const connected = { posthog: ok(data.posthog), grafana: ok(data.grafana), cloudflare: ok(data.cloudflare) };
  return (
    <Section title={t.linksTitle} t={t}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(data.links ?? []).map((l) => (
          <a
            key={l.key}
            href={l.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between rounded-2xl bg-white px-4 py-3 shadow hover:bg-[#FFE8D6]"
          >
            <span className="font-bold text-[#3B241B]">{t.tools[l.key] ?? l.key}</span>
            <span className="text-xs text-[#7A6254]">
              {connected[l.key] ? `${t.connected} · ` : ""}
              {t.open} ↗
            </span>
          </a>
        ))}
      </div>
    </Section>
  );
}

async function getJson(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}

export default function CockpitConsole() {
  const [lang, setLang] = useState(detectLang);
  const t = STRINGS[lang];
  const [state, setState] = useState("loading");
  const [data, setData] = useState(null);
  const [overview, setOverview] = useState(null);
  const [voice, setVoice] = useState(null);

  const load = useCallback(async (fresh = false) => {
    getJson("/api/admin/overview").then((b) => setOverview(b && b.counts ? b : null));
    getJson("/api/admin/voice-usage").then((b) => setVoice(b && typeof b === "object" ? b : null));
    setState((s) => (s === "ok" ? s : "loading"));
    try {
      const res = await fetch(`/api/admin/cockpit${fresh ? "?fresh=1" : ""}`);
      if (res.status === 401) return setState("unauth");
      if (res.status === 403) return setState("forbidden");
      if (!res.ok) return setState("error");
      const body = await res.json().catch(() => null);
      if (!body || !body.server) return setState("error");
      setData(body);
      setState("ok");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const readAt = data?.tools_read_at
    ? new Date(data.tools_read_at).toLocaleTimeString(lang === "en" ? "en-GB" : "es-AR", { hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <div className="min-h-screen w-full bg-[#FFF7EF] p-4 sm:p-8">
      <div className="mx-auto w-full max-w-5xl">
        <AdminConsoleNav active="cockpit" lang={lang} />
        <header className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#3B241B]">{t.title}</h1>
            <p className="mt-1 text-sm text-[#7A6254]">{t.subtitle}</p>
            {readAt && <p className="mt-1 text-xs text-[#7A6254]">{t.readAt(readAt)}</p>}
          </div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={() => load(true)}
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
            <a href={SIGN_IN_HREF("/cockpit")} className="inline-block rounded-xl bg-[#FF6F61] px-4 py-3 font-bold text-white">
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
            <button type="button" onClick={() => load(true)} className="rounded-xl bg-[#FF6F61] px-4 py-2 font-bold text-white">
              {t.retry}
            </button>
          </div>
        )}
        {state === "ok" && data && (
          <>
            <HealthSection data={data} t={t} />
            <PawpiSection overview={overview} voice={voice} t={t} />
            <UsageSection ph={data.posthog} t={t} />
            <ClaudeSection ph={data.posthog} t={t} />
            <LinksSection data={data} t={t} />
          </>
        )}
      </div>
    </div>
  );
}
