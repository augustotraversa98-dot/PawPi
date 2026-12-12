import { useCallback, useEffect, useState } from "react";
import AdminConsoleNav, { SIGN_IN_HREF } from "@/components/admin/AdminConsoleNav";

// /product — how people move through the app, to decide what to improve: funnels and where they drop, the screens where
// people leave the app, paths between screens, time per screen, what they tap, slow screens, forms they abandon and errors.
// From the admin-only GET /api/admin/product (0196: anonymous daily counters from the app's telemetry, no account). Counts
// are events, never people. No sample numbers: before 0196 the page says it is not set up.

export const STRINGS = {
  en: {
    title: "Product",
    subtitle: "How people use the app: anonymous counts from the app's telemetry (no account, nobody is tracked).",
    days: { 7: "7 days", 30: "30 days", 90: "90 days" },
    platforms: { all: "All", ios: "iPhone", android: "Android" },
    loading: "Loading…",
    signInPrompt: "Please sign in to continue.",
    goToSignIn: "Go to sign in",
    noAccess: "You don't have access to product analytics.",
    loadError: "Couldn't load product analytics.",
    retry: "Retry",
    unavailable: "Product analytics is not set up on this server yet (migration 0196).",
    empty: "Nothing counted in this period yet. Counting starts once the server update is live; time per screen, exit screens and paths need the app update too.",
    note: "Counts are events, not people. Funnel steps are sent once per phone, so funnels read close to people. Days are UTC.",
    tiles: {
      sessions: "Sessions",
      sessionsDetail: (cold, warm) => `${cold} app opens · ${warm} returns after 30+ min`,
      length: "Typical session",
      lengthDetail: "Half of the visits are shorter than this",
      views: "Screens opened",
      errors: "Errors",
    },
    dailyTitle: "Sessions per day",
    funnelsTitle: "Funnels",
    funnelsNote: "Each step with how many got there, the share of the step before, and of the first step. The biggest drop is the bottleneck.",
    funnelNames: { activation: "Sign-up to first post", services: "Services to booking", health_logging: "Health logging", routines: "Routines", voice: "Voice" },
    bottleneck: "Bottleneck",
    lostHere: (n) => `${n} lost here`,
    exitsTitle: "Where people leave the app",
    exitsNote: "The screen that was open when the app went to the background.",
    screensTitle: "Screens",
    screensCols: { screen: "Screen", views: "Opened", time: "Typical time", exitRate: "Leave app here", errors: "Errors", slow: "Slow to load", taps: "Taps" },
    flowsTitle: "Most common paths",
    flowsNote: "From one screen to the next. The share is out of everything that left the first screen.",
    tapsTitle: "Most tapped",
    formsTitle: "Forms: where people give up",
    formsCols: { form: "Form", step: "Step", view: "Seen", complete: "Done", abandon: "Gave up", rate: "Gave up %" },
    featuresTitle: "Features used",
    errorsTitle: "Errors by screen",
    redirectsTitle: "Unexpected jumps to sign-in or onboarding",
    none: "None in this period.",
    durations: { lt10: "< 10 s", lt60: "10 s – 1 min", lt300: "1 – 5 min", lt900: "5 – 15 min", lt3600: "15 – 60 min", gte3600: "1 h +" },
    loads: { lt100: "< 0.1 s", lt300: "< 0.3 s", lt1000: "< 1 s", lt3000: "1 – 3 s", lt10000: "3 – 10 s", gte10000: "10 s +" },
    count: "Count",
    share: "Share",
    dash: "—",
    refresh: "Refresh",
    langToggle: "ES",
  },
  es: {
    title: "Producto",
    subtitle: "Cómo usa la gente la app: conteos anónimos de la telemetría de la app (sin cuenta, no se sigue a nadie).",
    days: { 7: "7 días", 30: "30 días", 90: "90 días" },
    platforms: { all: "Todas", ios: "iPhone", android: "Android" },
    loading: "Cargando…",
    signInPrompt: "Iniciá sesión para continuar.",
    goToSignIn: "Ir a iniciar sesión",
    noAccess: "No tenés acceso a la analítica de producto.",
    loadError: "No se pudo cargar la analítica de producto.",
    retry: "Reintentar",
    unavailable: "La analítica de producto todavía no está configurada en este servidor (migración 0196).",
    empty: "Todavía no hay nada contado en este período. El conteo empieza cuando la actualización del servidor está activa; el tiempo por pantalla, las pantallas de salida y los recorridos también necesitan la actualización de la app.",
    note: "Los conteos son eventos, no personas. Los pasos de los embudos se envían una vez por teléfono, así que se leen casi como personas. Los días son UTC.",
    tiles: {
      sessions: "Sesiones",
      sessionsDetail: (cold, warm) => `${cold} aperturas · ${warm} vueltas después de 30+ min`,
      length: "Sesión típica",
      lengthDetail: "La mitad de las visitas dura menos que esto",
      views: "Pantallas abiertas",
      errors: "Errores",
    },
    dailyTitle: "Sesiones por día",
    funnelsTitle: "Embudos",
    funnelsNote: "Cada paso con cuántos llegaron, el porcentaje del paso anterior y del primero. La mayor caída es el cuello de botella.",
    funnelNames: { activation: "Registro hasta el primer post", services: "Servicios hasta la reserva", health_logging: "Registro de salud", routines: "Rutinas", voice: "Voz" },
    bottleneck: "Cuello de botella",
    lostHere: (n) => `${n} se pierden acá`,
    exitsTitle: "Dónde la gente deja la app",
    exitsNote: "La pantalla abierta cuando la app pasó a segundo plano.",
    screensTitle: "Pantallas",
    screensCols: { screen: "Pantalla", views: "Abiertas", time: "Tiempo típico", exitRate: "Salen de la app acá", errors: "Errores", slow: "Lentas al cargar", taps: "Toques" },
    flowsTitle: "Recorridos más comunes",
    flowsNote: "De una pantalla a la siguiente. El porcentaje es sobre todo lo que salió de la primera pantalla.",
    tapsTitle: "Lo más tocado",
    formsTitle: "Formularios: dónde abandonan",
    formsCols: { form: "Formulario", step: "Paso", view: "Vistos", complete: "Completos", abandon: "Abandonos", rate: "Abandono %" },
    featuresTitle: "Funciones usadas",
    errorsTitle: "Errores por pantalla",
    redirectsTitle: "Saltos inesperados a inicio de sesión u onboarding",
    none: "Ninguno en este período.",
    durations: { lt10: "< 10 s", lt60: "10 s – 1 min", lt300: "1 – 5 min", lt900: "5 – 15 min", lt3600: "15 – 60 min", gte3600: "1 h +" },
    loads: { lt100: "< 0,1 s", lt300: "< 0,3 s", lt1000: "< 1 s", lt3000: "1 – 3 s", lt10000: "3 – 10 s", gte10000: "10 s +" },
    count: "Cantidad",
    share: "Porcentaje",
    dash: "—",
    refresh: "Actualizar",
    langToggle: "EN",
  },
};

function detectLang() {
  if (typeof navigator === "undefined") return "es";
  return (navigator.language || "es").toLowerCase().startsWith("en") ? "en" : "es";
}

// A registry token as words: "booking_start" -> "booking start".
export const words = (token) => String(token ?? "").replace(/_/g, " ");
const pctText = (v, t) => (v == null ? t.dash : `${v}%`);

function Tile({ label, value, detail }) {
  return (
    <div className="rounded-2xl bg-white p-5 shadow">
      <p className="text-xs font-bold uppercase tracking-wide text-[#7A6254]">{label}</p>
      <p className="mt-1 text-3xl font-bold text-[#3B241B]">{value}</p>
      {detail && <p className="mt-1 text-sm text-[#7A6254]">{detail}</p>}
    </div>
  );
}

function Section({ title, note, children }) {
  return (
    <section className="mt-6 rounded-2xl bg-white p-5 shadow" aria-label={title}>
      <h2 className="text-lg font-bold text-[#3B241B]">{title}</h2>
      {note && <p className="mb-3 text-sm text-[#7A6254]">{note}</p>}
      {children}
    </section>
  );
}

// A row with a proportional bar behind the label (one flat brand colour).
function BarRow({ label, value, max, right }) {
  const width = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <li className="relative overflow-hidden rounded-lg">
      <div className="absolute inset-y-0 left-0 bg-[#FFE3DF]" style={{ width: `${width}%` }} aria-hidden="true" />
      <div className="relative flex items-center justify-between gap-3 px-3 py-1.5 text-sm text-[#3B241B]">
        <span className="truncate">{label}</span>
        <span className="shrink-0 font-bold">{right ?? value}</span>
      </div>
    </li>
  );
}

function Empty({ t }) {
  return <p className="text-sm text-[#7A6254]">{t.none}</p>;
}

export function FunnelCard({ funnel, t }) {
  const max = Math.max(1, ...funnel.steps.map((s) => s.count));
  return (
    <div className="rounded-xl border border-[#F5EDE4] p-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-bold text-[#3B241B]">{t.funnelNames[funnel.name] ?? words(funnel.name)}</h3>
        {funnel.bottleneck && (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
            {t.bottleneck}: {words(funnel.bottleneck)}
          </span>
        )}
      </div>
      <ol className="space-y-1">
        {funnel.steps.map((s, i) => (
          <BarRow
            key={s.step}
            label={`${i + 1}. ${words(s.step)}${s.lost > 0 ? ` · ${t.lostHere(s.lost)}` : ""}`}
            value={s.count}
            max={max}
            right={i === 0 ? String(s.count) : `${s.count} · ${pctText(s.fromPrevious, t)} · ${pctText(s.fromFirst, t)}`}
          />
        ))}
      </ol>
    </div>
  );
}

function DailyBars({ daily, t }) {
  const values = daily.map((d) => d.sessions);
  const max = Math.max(1, ...values);
  const w = 600;
  const h = 80;
  const bw = daily.length ? w / daily.length : w;
  const total = values.reduce((a, b) => a + b, 0);
  return (
    <Section title={t.dailyTitle}>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-24 w-full" role="img" aria-label={`${t.dailyTitle}: ${total}`} preserveAspectRatio="none">
        <line x1="0" y1={h - 0.5} x2={w} y2={h - 0.5} stroke="#F5EDE4" />
        {daily.map((d, i) => {
          const bh = d.sessions === 0 ? 0 : Math.max(2, (d.sessions / max) * (h - 4));
          return (
            <rect key={d.day} x={i * bw + 1} y={h - bh} width={Math.max(1, bw - 2)} height={bh} rx="1.5" fill="#FF6F61">
              <title>{`${d.day}: ${d.sessions}`}</title>
            </rect>
          );
        })}
      </svg>
      {daily.length > 0 && (
        <div className="flex justify-between text-[10px] text-[#7A6254]">
          <span>{daily[0].day}</span>
          <span>{daily[daily.length - 1].day}</span>
        </div>
      )}
    </Section>
  );
}

export default function ProductConsole() {
  const [lang, setLang] = useState(detectLang);
  const t = STRINGS[lang];
  const [days, setDays] = useState(30);
  const [platform, setPlatform] = useState("all");
  // 'loading' | 'ok' | 'unauth' | 'forbidden' | 'error' | 'unavailable'
  const [state, setState] = useState("loading");
  const [data, setData] = useState(null);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const qs = `days=${days}${platform === "all" ? "" : `&platform=${platform}`}`;
      const res = await fetch(`/api/admin/product?${qs}`);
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
  }, [days, platform]);

  useEffect(() => {
    load();
  }, [load]);

  const chip = (active) =>
    `rounded-full px-3 py-1.5 text-xs font-bold ring-1 ${active ? "bg-[#3B241B] text-white ring-[#3B241B]" : "bg-white text-[#7A6254] ring-[#E7D3C2]"}`;

  const d = data;
  const s = d?.sessions;

  return (
    <div className="min-h-screen w-full bg-[#FFF7EF] p-4 sm:p-8">
      <div className="mx-auto w-full max-w-5xl">
        <AdminConsoleNav active="product" lang={lang} />
        <header className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#3B241B]">{t.title}</h1>
            <p className="mt-1 text-sm text-[#7A6254]">{t.subtitle}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" onClick={load} className={chip(false)}>
              {t.refresh}
            </button>
            <button type="button" onClick={() => setLang((l) => (l === "en" ? "es" : "en"))} aria-label="Toggle language" className={chip(false)}>
              {t.langToggle}
            </button>
          </div>
        </header>

        <div className="mb-5 flex flex-wrap gap-2">
          {[7, 30, 90].map((n) => (
            <button key={n} type="button" aria-pressed={days === n} onClick={() => setDays(n)} className={chip(days === n)}>
              {t.days[n]}
            </button>
          ))}
          <span className="mx-1 w-px bg-[#E7D3C2]" aria-hidden="true" />
          {["all", "ios", "android"].map((p) => (
            <button key={p} type="button" aria-pressed={platform === p} onClick={() => setPlatform(p)} className={chip(platform === p)}>
              {t.platforms[p]}
            </button>
          ))}
        </div>

        {state === "loading" && <p className="text-[#7A6254]">{t.loading}</p>}
        {state === "unauth" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="mb-4 text-[#3B241B]">{t.signInPrompt}</p>
            <a href={SIGN_IN_HREF("/product")} className="inline-block rounded-xl bg-[#FF6F61] px-4 py-3 font-bold text-white">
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
        {state === "ok" && d && !d.hasData && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="text-[#7A6254]">{t.empty}</p>
          </div>
        )}
        {state === "ok" && d && d.hasData && (
          <>
            <p className="mb-4 text-xs text-[#7A6254]">{t.note}</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Tile label={t.tiles.sessions} value={s.total} detail={t.tiles.sessionsDetail(s.cold, s.warm)} />
              <Tile label={t.tiles.length} value={s.medianLength ? t.durations[s.medianLength] : t.dash} detail={t.tiles.lengthDetail} />
              <Tile label={t.tiles.views} value={d.screens.reduce((a, x) => a + x.views, 0)} />
              <Tile label={t.tiles.errors} value={d.errors.reduce((a, x) => a + x.count, 0)} />
            </div>

            {Array.isArray(d.daily) && d.daily.length > 0 && <DailyBars daily={d.daily} t={t} />}

            <Section title={t.funnelsTitle} note={t.funnelsNote}>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {d.funnels.map((f) => (
                  <FunnelCard key={f.name} funnel={f} t={t} />
                ))}
              </div>
            </Section>

            <Section title={t.exitsTitle} note={t.exitsNote}>
              {d.exits.length === 0 ? (
                <Empty t={t} />
              ) : (
                <ul className="space-y-1">
                  {d.exits.map((e) => (
                    <BarRow key={e.screen} label={e.screen} value={e.count} max={d.exits[0].count} right={`${e.count} · ${pctText(e.share, t)}`} />
                  ))}
                </ul>
              )}
            </Section>

            <Section title={t.screensTitle}>
              {d.screens.length === 0 ? (
                <Empty t={t} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="text-xs uppercase tracking-wide text-[#7A6254]">
                        <th className="py-2 pr-4">{t.screensCols.screen}</th>
                        <th className="py-2 pr-4 text-right">{t.screensCols.views}</th>
                        <th className="py-2 pr-4">{t.screensCols.time}</th>
                        <th className="py-2 pr-4 text-right">{t.screensCols.exitRate}</th>
                        <th className="py-2 pr-4 text-right">{t.screensCols.slow}</th>
                        <th className="py-2 pr-4 text-right">{t.screensCols.errors}</th>
                        <th className="py-2 text-right">{t.screensCols.taps}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.screens.map((x) => (
                        <tr key={x.screen} className="border-t border-[#F5EDE4] text-[#3B241B]">
                          <td className="py-2 pr-4 font-bold">{x.screen}</td>
                          <td className="py-2 pr-4 text-right">{x.views}</td>
                          <td className="py-2 pr-4">{x.medianTime ? t.durations[x.medianTime] : t.dash}</td>
                          <td className="py-2 pr-4 text-right">{pctText(x.exitRate, t)}</td>
                          <td className="py-2 pr-4 text-right">{pctText(x.slowShare, t)}</td>
                          <td className="py-2 pr-4 text-right">{x.errors}</td>
                          <td className="py-2 text-right">{x.taps}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>

            <Section title={t.flowsTitle} note={t.flowsNote}>
              {d.flows.length === 0 ? (
                <Empty t={t} />
              ) : (
                <ul className="space-y-1">
                  {d.flows.map((f) => (
                    <BarRow
                      key={`${f.from}>${f.to}`}
                      label={`${f.from} → ${f.to}`}
                      value={f.count}
                      max={d.flows[0].count}
                      right={`${f.count} · ${pctText(f.shareOfFrom, t)}`}
                    />
                  ))}
                </ul>
              )}
            </Section>

            <div className="grid grid-cols-1 gap-0 lg:grid-cols-2 lg:gap-6">
              <Section title={t.tapsTitle}>
                {d.taps.length === 0 ? (
                  <Empty t={t} />
                ) : (
                  <ul className="space-y-1">
                    {d.taps.map((x) => (
                      <BarRow key={`${x.screen}>${x.target}`} label={`${words(x.target)} · ${x.screen}`} value={x.count} max={d.taps[0].count} />
                    ))}
                  </ul>
                )}
              </Section>
              <Section title={t.featuresTitle}>
                {d.features.length === 0 ? (
                  <Empty t={t} />
                ) : (
                  <ul className="space-y-1">
                    {d.features.map((x) => (
                      <BarRow key={x.feature} label={words(x.feature)} value={x.count} max={d.features[0].count} />
                    ))}
                  </ul>
                )}
              </Section>
            </div>

            <Section title={t.formsTitle}>
              {d.forms.length === 0 ? (
                <Empty t={t} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="text-xs uppercase tracking-wide text-[#7A6254]">
                        <th className="py-2 pr-4">{t.formsCols.form}</th>
                        <th className="py-2 pr-4">{t.formsCols.step}</th>
                        <th className="py-2 pr-4 text-right">{t.formsCols.view}</th>
                        <th className="py-2 pr-4 text-right">{t.formsCols.complete}</th>
                        <th className="py-2 pr-4 text-right">{t.formsCols.abandon}</th>
                        <th className="py-2 text-right">{t.formsCols.rate}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.forms.map((f) => (
                        <tr key={`${f.form}>${f.step}`} className="border-t border-[#F5EDE4] text-[#3B241B]">
                          <td className="py-2 pr-4 font-bold">{words(f.form)}</td>
                          <td className="py-2 pr-4">{words(f.step)}</td>
                          <td className="py-2 pr-4 text-right">{f.view}</td>
                          <td className="py-2 pr-4 text-right">{f.complete}</td>
                          <td className="py-2 pr-4 text-right">{f.abandon}</td>
                          <td className="py-2 text-right">{pctText(f.abandonRate, t)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>

            <div className="grid grid-cols-1 gap-0 lg:grid-cols-2 lg:gap-6">
              <Section title={t.errorsTitle}>
                {d.errors.length === 0 ? (
                  <Empty t={t} />
                ) : (
                  <ul className="space-y-1">
                    {d.errors.map((x) => (
                      <BarRow key={`${x.screen}>${x.kind}`} label={`${x.screen} · ${x.kind}`} value={x.count} max={d.errors[0].count} />
                    ))}
                  </ul>
                )}
              </Section>
              <Section title={t.redirectsTitle}>
                {d.redirects.length === 0 ? (
                  <Empty t={t} />
                ) : (
                  <ul className="space-y-1">
                    {d.redirects.map((x) => (
                      <BarRow key={`${x.from}>${x.to}`} label={`${x.from} → ${x.to}`} value={x.count} max={d.redirects[0].count} />
                    ))}
                  </ul>
                )}
              </Section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
