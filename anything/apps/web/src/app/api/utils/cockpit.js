// The admin Cockpit (/cockpit): the headline numbers of every outside tool PawPi runs on, read server-side so the
// console never holds a token and its strict CSP never has to allow another origin. docs/admin-cockpit.md.
//
// Each tool is optional and READ-ONLY. Without its env vars a tool answers { configured: false } (the page shows
// "not connected" and its link), and any failure answers { configured: true, error: "<code>" }: a tool can never break
// the page or another tool. Tokens are never returned, logged or echoed in an error; an error is one fixed code.
//
//   PostHog     POSTHOG_PERSONAL_API_KEY (personal API key, scope query:read only), POSTHOG_PROJECT_ID (default 395750),
//               POSTHOG_APP_HOST (default https://eu.posthog.com: the private API host, not the eu.i ingest host),
//               POSTHOG_DASHBOARD_ID (default 1206050, the "PawPi core" dashboard, used for the link only).
//   Grafana     GRAFANA_READ_TOKEN (a Viewer service-account token) + GRAFANA_URL (the stack's https origin; no default).
//   Cloudflare  CLOUDFLARE_ANALYTICS_TOKEN (API token with Zone > Analytics > Read only) + CLOUDFLARE_ZONE_ID.
//   Claude      no key: cost, calls, latency and errors come from the $ai_generation events in PostHog (no prompts).
//
// Only counts and sums leave this module: no install id, account, prompt or URL of a person.

const TIMEOUT_MS = 6000;
const DEFAULT_POSTHOG_APP_HOST = "https://eu.posthog.com";
const DEFAULT_POSTHOG_PROJECT_ID = "395750";
const DEFAULT_POSTHOG_DASHBOARD_ID = "1206050";

// The activation funnel's steps, in order (the PawPi core dashboard's "Activation funnel" insight).
export const ACTIVATION_STEPS = [
  "welcome_view",
  "signup_or_oauth_start",
  "auth_done",
  "onboarding_photo",
  "onboarding_dog_details",
  "onboarding_done",
  "first_post",
  "first_health_log",
];

const str = (v) => String(v ?? "").trim();
const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));
const round = (v, places = 2) => Math.round(num(v) * 10 ** places) / 10 ** places;
const isHttpsOrigin = (v) => /^https:\/\/[a-z0-9.-]+$/i.test(v);
const origin = (v, fallback) => {
  const o = str(v).replace(/\/+$/, "");
  return isHttpsOrigin(o) ? o : fallback;
};
const digits = (v, fallback) => (/^\d+$/.test(str(v)) ? str(v) : fallback);

export function cockpitConfig(env = process.env) {
  const posthogHost = origin(env.POSTHOG_APP_HOST, DEFAULT_POSTHOG_APP_HOST);
  const projectId = digits(env.POSTHOG_PROJECT_ID, DEFAULT_POSTHOG_PROJECT_ID);
  const dashboardId = digits(env.POSTHOG_DASHBOARD_ID, DEFAULT_POSTHOG_DASHBOARD_ID);
  const grafanaUrl = origin(env.GRAFANA_URL, "");
  const zoneId = /^[a-f0-9]{32}$/i.test(str(env.CLOUDFLARE_ZONE_ID)) ? str(env.CLOUDFLARE_ZONE_ID) : "";
  return {
    posthog: {
      key: str(env.POSTHOG_PERSONAL_API_KEY),
      host: posthogHost,
      projectId,
      dashboardUrl: `${posthogHost}/project/${projectId}/dashboard/${dashboardId}`,
    },
    grafana: { token: str(env.GRAFANA_READ_TOKEN), url: grafanaUrl },
    cloudflare: { token: str(env.CLOUDFLARE_ANALYTICS_TOKEN), zoneId },
  };
}

/** fetch with a timeout; throws an Error whose message is a fixed code, never upstream text. */
async function getJson(fetchImpl, url, init) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { ...init, signal: ctrl.signal });
    if (res.status === 401 || res.status === 403) throw new Error("unauthorized");
    if (res.status === 429) throw new Error("rate_limited");
    if (!res.ok) throw new Error("upstream_error");
    return await res.json().catch(() => {
      throw new Error("bad_response");
    });
  } catch (e) {
    if (e?.name === "AbortError") throw new Error("timeout");
    if (["unauthorized", "rate_limited", "upstream_error", "bad_response"].includes(e?.message)) throw e;
    throw new Error("unreachable");
  } finally {
    clearTimeout(timer);
  }
}

const errorCode = (e) => (typeof e?.message === "string" && /^[a-z_]+$/.test(e.message) ? e.message : "error");

// ---------------------------------------------------------------- PostHog (app usage + Claude) --------------------------

export const POSTHOG_QUERIES = {
  usage:
    "SELECT uniqIf(distinct_id, timestamp >= now() - INTERVAL 1 DAY) AS d1, uniqIf(distinct_id, timestamp >= now() - INTERVAL 7 DAY) AS d7, " +
    "uniq(distinct_id) AS d30, countIf(timestamp >= now() - INTERVAL 7 DAY) AS sessions_7d " +
    "FROM events WHERE event = 'session_start' AND timestamp >= now() - INTERVAL 30 DAY",
  languages:
    "SELECT lower(splitByChar('-', coalesce(toString(properties.locale), ''))[1]) AS lang, uniq(distinct_id) AS installs " +
    "FROM events WHERE event = 'session_start' AND timestamp >= now() - INTERVAL 7 DAY GROUP BY lang ORDER BY installs DESC LIMIT 8",
  activation:
    "SELECT toString(properties.step) AS step, uniq(distinct_id) AS installs FROM events " +
    "WHERE event = 'funnel_step' AND properties.funnel = 'activation' AND timestamp >= now() - INTERVAL 30 DAY GROUP BY step",
  claude:
    "SELECT countIf(timestamp >= now() - INTERVAL 1 DAY) AS calls_24h, countIf(timestamp >= now() - INTERVAL 7 DAY) AS calls_7d, " +
    "sumIf(toFloat(properties.$ai_total_cost_usd), timestamp >= now() - INTERVAL 1 DAY) AS cost_24h, " +
    "sumIf(toFloat(properties.$ai_total_cost_usd), timestamp >= now() - INTERVAL 7 DAY) AS cost_7d, " +
    "sumIf(toFloat(properties.$ai_total_cost_usd), timestamp >= toStartOfMonth(now())) AS cost_month, " +
    "quantileIf(0.95)(toFloat(properties.$ai_latency), timestamp >= now() - INTERVAL 7 DAY) AS p95_7d, " +
    "countIf(properties.$ai_is_error = true AND timestamp >= now() - INTERVAL 7 DAY) AS errors_7d " +
    "FROM events WHERE event = '$ai_generation' AND timestamp >= now() - INTERVAL 31 DAY",
  claudeFeatures:
    "SELECT toString(properties.feature) AS feature, count() AS calls, sum(toFloat(properties.$ai_total_cost_usd)) AS cost, " +
    "quantile(0.95)(toFloat(properties.$ai_latency)) AS p95, countIf(properties.$ai_is_error = true) AS errors " +
    "FROM events WHERE event = '$ai_generation' AND timestamp >= now() - INTERVAL 7 DAY GROUP BY feature ORDER BY cost DESC, calls DESC LIMIT 10",
};

async function posthogQuery(fetchImpl, cfg, name) {
  const body = await getJson(fetchImpl, `${cfg.host}/api/projects/${cfg.projectId}/query/`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: { kind: "HogQLQuery", query: POSTHOG_QUERIES[name] }, name: `pawpi-cockpit-${name}` }),
  });
  if (!Array.isArray(body?.results)) throw new Error("bad_response");
  return body.results;
}

/** Shapes the five PostHog answers (arrays of rows) into the Cockpit's numbers. Pure, for tests. */
export function shapePosthog({ usage, languages, activation, claude, claudeFeatures }) {
  const [u = []] = usage;
  const [c = []] = claude;
  const reached = new Map(activation.map(([step, n]) => [String(step), num(n)]));
  const first = reached.get(ACTIVATION_STEPS[0]) ?? 0;
  return {
    installs: { d1: num(u[0]), d7: num(u[1]), d30: num(u[2]), sessions7d: num(u[3]) },
    languages: languages
      .map(([lang, n]) => ({ lang: str(lang) || "unknown", installs: num(n) }))
      .filter((l) => l.installs > 0),
    activation: ACTIVATION_STEPS.map((step) => {
      const installs = reached.get(step) ?? 0;
      return { step, installs, percent: first > 0 ? Math.round((installs / first) * 100) : 0 };
    }),
    claude: {
      calls24h: num(c[0]),
      calls7d: num(c[1]),
      cost24hUsd: round(c[2]),
      cost7dUsd: round(c[3]),
      costMonthUsd: round(c[4]),
      p95LatencyS: c[5] === null || c[5] === undefined ? null : round(c[5], 1),
      errors7d: num(c[6]),
      byFeature: claudeFeatures.map(([feature, calls, cost, p95, errors]) => ({
        feature: str(feature) || "unknown",
        calls: num(calls),
        costUsd: round(cost),
        p95LatencyS: p95 === null || p95 === undefined ? null : round(p95, 1),
        errors: num(errors),
      })),
    },
  };
}

export async function readPosthog(cfg, fetchImpl) {
  const link = cfg.dashboardUrl;
  if (!cfg.key) return { configured: false, link };
  try {
    const names = Object.keys(POSTHOG_QUERIES);
    const answers = await Promise.all(names.map((n) => posthogQuery(fetchImpl, cfg, n)));
    return { configured: true, link, ...shapePosthog(Object.fromEntries(names.map((n, i) => [n, answers[i]]))) };
  } catch (e) {
    return { configured: true, link, error: errorCode(e) };
  }
}

// ---------------------------------------------------------------- Grafana (alert rules) ---------------------------------

/** Grafana's Prometheus-style rules answer -> counts by state and the names of the rules that fire or are pending. */
export function shapeGrafana(body) {
  const groups = Array.isArray(body?.data?.groups) ? body.data.groups : [];
  const counts = { firing: 0, pending: 0, ok: 0, error: 0, total: 0 };
  const attention = [];
  for (const g of groups) {
    for (const r of Array.isArray(g?.rules) ? g.rules : []) {
      counts.total += 1;
      const state = str(r?.state).toLowerCase();
      const health = str(r?.health).toLowerCase();
      if (state === "firing" || state === "alerting") counts.firing += 1;
      else if (state === "pending") counts.pending += 1;
      else counts.ok += 1;
      if (health === "error" || health === "nodata") counts.error += 1;
      if (state === "firing" || state === "alerting" || state === "pending") {
        attention.push({
          name: str(r?.name).slice(0, 120) || "unnamed",
          state: state === "pending" ? "pending" : "firing",
          severity: str(r?.labels?.severity || r?.labels?.tier).slice(0, 20) || null,
        });
      }
    }
  }
  attention.sort((a, b) => (a.state === b.state ? a.name.localeCompare(b.name) : a.state === "firing" ? -1 : 1));
  return { alerts: counts, attention: attention.slice(0, 20) };
}

export async function readGrafana(cfg, fetchImpl) {
  const link = cfg.url ? `${cfg.url}/alerting/list` : "https://grafana.com/auth/sign-in";
  if (!cfg.token || !cfg.url) return { configured: false, link };
  try {
    const body = await getJson(fetchImpl, `${cfg.url}/api/prometheus/grafana/api/v1/rules`, {
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: "application/json" },
    });
    return { configured: true, link, ...shapeGrafana(body) };
  } catch (e) {
    return { configured: true, link, error: errorCode(e) };
  }
}

// ---------------------------------------------------------------- Cloudflare (edge traffic, 24 h) -----------------------

export const CLOUDFLARE_QUERY =
  "query($zone: String!, $since: Time!, $until: Time!) { viewer { zones(filter: { zoneTag: $zone }) { " +
  "httpRequests1hGroups(limit: 48, filter: { datetime_geq: $since, datetime_lt: $until }) { " +
  "sum { requests cachedRequests threats responseStatusMap { edgeResponseStatus requests } } } } } }";

export function shapeCloudflare(body) {
  if (Array.isArray(body?.errors) && body.errors.length) throw new Error("upstream_error");
  const zone = body?.data?.viewer?.zones?.[0];
  if (!zone) throw new Error("bad_response");
  const t = { requests: 0, cached: 0, threats: 0, errors5xx: 0, errors4xx: 0 };
  for (const g of zone.httpRequests1hGroups ?? []) {
    const s = g?.sum ?? {};
    t.requests += num(s.requests);
    t.cached += num(s.cachedRequests);
    t.threats += num(s.threats);
    for (const st of s.responseStatusMap ?? []) {
      const code = num(st?.edgeResponseStatus);
      if (code >= 500) t.errors5xx += num(st?.requests);
      else if (code >= 400) t.errors4xx += num(st?.requests);
    }
  }
  const pct = (n) => (t.requests > 0 ? round((n / t.requests) * 100, 1) : 0);
  return {
    requests24h: t.requests,
    cachedPercent: pct(t.cached),
    threats24h: t.threats,
    errors5xx24h: t.errors5xx,
    errors5xxPercent: pct(t.errors5xx),
    errors4xx24h: t.errors4xx,
  };
}

export async function readCloudflare(cfg, fetchImpl, now = new Date()) {
  const link = "https://dash.cloudflare.com/";
  if (!cfg.token || !cfg.zoneId) return { configured: false, link };
  try {
    const until = new Date(Math.floor(now.getTime() / 3600000) * 3600000);
    const since = new Date(until.getTime() - 24 * 3600000);
    const body = await getJson(fetchImpl, "https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        query: CLOUDFLARE_QUERY,
        variables: { zone: cfg.zoneId, since: since.toISOString(), until: until.toISOString() },
      }),
    });
    return { configured: true, link, ...shapeCloudflare(body) };
  } catch (e) {
    return { configured: true, link, error: errorCode(e) };
  }
}

// ---------------------------------------------------------------- Link-outs ---------------------------------------------

/** The other tools, for "open in": plain links (nothing is read from them). */
export function toolLinks(cfg, env = process.env) {
  // Railway sets these on every deploy, so the link opens PawPi's own service.
  const id = (v) => (/^[a-f0-9-]{36}$/i.test(str(v)) ? str(v) : "");
  const project = id(env.RAILWAY_PROJECT_ID);
  const service = id(env.RAILWAY_SERVICE_ID);
  const environment = id(env.RAILWAY_ENVIRONMENT_ID);
  const railway = project
    ? `https://railway.com/project/${project}${service ? `/service/${service}` : ""}${environment ? `?environmentId=${environment}` : ""}`
    : "https://railway.com/dashboard";
  return [
    { key: "posthog", url: cfg.posthog.dashboardUrl },
    { key: "grafana", url: cfg.grafana.url || "https://grafana.com/auth/sign-in" },
    { key: "railway", url: railway },
    { key: "cloudflare", url: "https://dash.cloudflare.com/" },
    { key: "anthropic", url: "https://console.anthropic.com/usage" },
    { key: "supabase", url: "https://supabase.com/dashboard/projects" },
    { key: "assemblyai", url: "https://www.assemblyai.com/dashboard" },
    { key: "github", url: "https://github.com/augustotraversa98-dot/PawPi/actions" },
    { key: "appStore", url: "https://appstoreconnect.apple.com/apps" },
    { key: "playConsole", url: "https://play.google.com/console" },
    { key: "mercadopago", url: "https://www.mercadopago.com.ar/developers/panel/app" },
  ];
}

/** Everything the Cockpit reads from outside tools, in parallel. Never throws. */
export async function readCockpit({ env = process.env, fetchImpl = (...a) => globalThis.fetch(...a), now = new Date() } = {}) {
  const cfg = cockpitConfig(env);
  const [posthog, grafana, cloudflare] = await Promise.all([
    readPosthog(cfg.posthog, fetchImpl),
    readGrafana(cfg.grafana, fetchImpl),
    readCloudflare(cfg.cloudflare, fetchImpl, now),
  ]);
  return { posthog, grafana, cloudflare, links: toolLinks(cfg, env) };
}
