#!/usr/bin/env node
// Read-only production health digest from Grafana Cloud (metrics + aggregated client logs).  Node >= 18, ZERO dependencies.
//
//   GRAFANA_URL=https://<stack>.grafana.net GRAFANA_READ_TOKEN=glsa_... node scripts/observability/health-digest.mjs
//       Prints a Markdown digest of the last 6 h: server 5xx, slow routes, DB latency/errors, event-loop lag, health-deep,
//       client errors, client API 5xx, auth_diag (session-loss diagnostics), slow screens and telemetry ingest results.
//   ... --hours 24        window (1..168, default 6)
//   ... --format json     machine-readable output (one object per query)
//   ... --out FILE        also write the output to FILE
//
// WHO RUNS IT: the 6-hourly health sweep and the nightly improvement run (docs/ops/self-improving-loop.md), and a trusted
// step of the autofix workflow BEFORE the model starts (the model gets the digest as data, never the token).
//
// SAFETY (enforced in code, covered by anything/apps/web/src/observability/health-digest.test.js):
//   * GET only. The HTTP helper is created with an EMPTY write allow-list, so any POST/PUT/PATCH/DELETE throws before a
//     request is made. Use a Viewer service-account token anyway (least privilege).
//   * Aggregates only: every Loki query is a `sum by (...)` of `count_over_time`, so no raw log line (install_id,
//     session_id) is ever fetched or printed.
//   * The token is never printed; errors carry the query id + HTTP status only.
//   * One failing query never hides the others: it is reported as "query failed (HTTP nnn)".
//
// Env: GRAFANA_URL, GRAFANA_READ_TOKEN (falls back to GRAFANA_SA_TOKEN), optional GRAFANA_PROM_DS / GRAFANA_LOKI_DS
//      (datasource uid or name). Without overrides the datasources are listed (/api/datasources); when the token may not list
//      them (Viewer gets 403 on some stacks) the Grafana Cloud default uids `grafanacloud-prom` / `grafanacloud-logs` are used.
//
// Exit codes: 0 ok (some queries may have failed; see output) | 1 usage | 2 config missing | 3 every query failed

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApplyError, EXIT, createHttp, pickDatasource } from './apply-grafana.mjs';

export const DEFAULT_DS_UIDS = Object.freeze({ prometheus: 'grafanacloud-prom', loki: 'grafanacloud-logs' });
export const READ_ONLY = Object.freeze([]); // no write path is allowed, ever

/**
 * The digest. `kind` decides how the value is printed: ratio (as %), seconds, count, bool (1 = ok).
 * `{W}` is replaced by the window (e.g. 6h). Keep label sets small: the digest is read by people and by agents.
 */
export const QUERIES = Object.freeze([
  // ---- server (Railway web service)
  { id: 'requests', section: 'Server', title: 'Requests', ds: 'prometheus', kind: 'count',
    expr: 'sum(increase(pawpi_http_requests_total[{W}]))' },
  { id: 'error_ratio', section: 'Server', title: '5xx share of requests', ds: 'prometheus', kind: 'ratio',
    expr: 'sum(increase(pawpi_http_requests_total{status_class="5xx"}[{W}])) / clamp_min(sum(increase(pawpi_http_requests_total[{W}])), 1)' },
  { id: 'top_5xx_routes', section: 'Server', title: 'Routes with 5xx', ds: 'prometheus', kind: 'count',
    expr: 'topk(5, sum by (route) (increase(pawpi_http_requests_total{status_class="5xx"}[{W}]))) > 0' },
  { id: 'slow_routes', section: 'Server', title: 'Slowest routes (p95)', ds: 'prometheus', kind: 'seconds',
    expr: 'topk(5, histogram_quantile(0.95, sum by (le, route) (rate(pawpi_http_request_duration_seconds_bucket{route!="/__page"}[{W}]))))' },
  { id: 'db_p95', section: 'Server', title: 'DB query p95 by operation', ds: 'prometheus', kind: 'seconds',
    expr: 'histogram_quantile(0.95, sum by (le, op) (rate(pawpi_db_query_duration_seconds_bucket[{W}])))' },
  { id: 'db_errors', section: 'Server', title: 'DB errors', ds: 'prometheus', kind: 'count',
    expr: 'sum by (op, sqlstate) (increase(pawpi_db_errors_total[{W}])) > 0' },
  { id: 'event_loop_lag', section: 'Server', title: 'Max event-loop lag', ds: 'prometheus', kind: 'seconds',
    expr: 'max(max_over_time(pawpi_process_event_loop_lag_seconds[{W}]))' },
  { id: 'health_deep', section: 'Server', title: 'Health-deep always OK in window', ds: 'prometheus', kind: 'bool',
    expr: 'min(min_over_time(pawpi_health_deep_ok[{W}]))' },
  // ---- mobile client (anonymous telemetry)
  { id: 'client_errors', section: 'Mobile app', title: 'Client errors (kind, screen, version)', ds: 'prometheus', kind: 'count',
    expr: 'topk(10, sum by (kind, screen, app_version) (increase(pawpi_client_errors_total[{W}]))) > 0' },
  { id: 'client_api_5xx', section: 'Mobile app', title: 'API 5xx seen by the app (area, version)', ds: 'prometheus', kind: 'count',
    expr: 'topk(5, sum by (area, app_version) (increase(pawpi_client_api_calls_total{status_class="5xx"}[{W}]))) > 0' },
  { id: 'auth_diag', section: 'Mobile app', title: 'auth_diag (session diagnostics)', ds: 'prometheus', kind: 'count',
    expr: 'sum by (diag, app_version) (increase(pawpi_client_auth_diag_total[{W}])) > 0' },
  { id: 'auth_diag_logs', section: 'Mobile app', title: 'auth_diag events in Loki (by kind, platform)', ds: 'loki', kind: 'count',
    expr: 'sum by (kind, platform) (count_over_time({job="pawpi-client", event="auth_diag"} | json kind="props.kind" [{W}]))' },
  { id: 'slow_screens', section: 'Mobile app', title: 'Slowest screens to ready (p95)', ds: 'prometheus', kind: 'seconds',
    expr: 'topk(5, histogram_quantile(0.95, sum by (le, screen) (rate(pawpi_client_screen_ready_seconds_bucket[{W}]))))' },
  { id: 'ingest', section: 'Mobile app', title: 'Telemetry ingest results', ds: 'prometheus', kind: 'count',
    expr: 'sum by (result) (increase(pawpi_telemetry_ingest_total[{W}]))' },
]);

export class DigestError extends ApplyError {}

export function parseArgs(argv) {
  const opts = { hours: 6, format: 'md', out: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--hours') opts.hours = Number(argv[++i]);
    else if (a === '--format') opts.format = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else throw new DigestError(`unknown argument: ${a}`, EXIT.USAGE);
  }
  if (!Number.isInteger(opts.hours) || opts.hours < 1 || opts.hours > 168) throw new DigestError('--hours must be an integer 1..168', EXIT.USAGE);
  if (!['md', 'json'].includes(opts.format)) throw new DigestError('--format must be md or json', EXIT.USAGE);
  if (opts.out === undefined) throw new DigestError('--out needs a file path', EXIT.USAGE);
  return opts;
}

export const USAGE = `Usage: node scripts/observability/health-digest.mjs [--hours N] [--format md|json] [--out FILE]
Env: GRAFANA_URL, GRAFANA_READ_TOKEN (Viewer service-account token), optional GRAFANA_PROM_DS / GRAFANA_LOKI_DS.`;

export function renderExpr(expr, hours) {
  return expr.split('{W}').join(`${hours}h`);
}

/** Resolve the two datasource uids. Never fails on a 403 listing: falls back to the Grafana Cloud defaults. */
export async function resolveReadDatasources(http, env = {}) {
  const res = await http.get('/api/datasources');
  if (res.status === 200 && Array.isArray(res.json)) {
    const prom = pickDatasource(res.json, 'prometheus', env.GRAFANA_PROM_DS);
    const loki = pickDatasource(res.json, 'loki', env.GRAFANA_LOKI_DS);
    return {
      prometheus: prom?.uid ?? env.GRAFANA_PROM_DS ?? DEFAULT_DS_UIDS.prometheus,
      loki: loki?.uid ?? env.GRAFANA_LOKI_DS ?? DEFAULT_DS_UIDS.loki,
      source: 'listed',
    };
  }
  if (res.status === 401) throw new DigestError('token rejected (HTTP 401): check GRAFANA_READ_TOKEN', EXIT.GRAFANA);
  return {
    prometheus: env.GRAFANA_PROM_DS || DEFAULT_DS_UIDS.prometheus,
    loki: env.GRAFANA_LOKI_DS || DEFAULT_DS_UIDS.loki,
    source: `fallback (datasource list HTTP ${res.status})`,
  };
}

export function queryPath(dsUid, ds, expr, nowSec) {
  const qs = new URLSearchParams({ query: expr, time: String(nowSec) }).toString();
  const base = `/api/datasources/proxy/uid/${encodeURIComponent(dsUid)}`;
  return ds === 'loki' ? `${base}/loki/api/v1/query?${qs}` : `${base}/api/v1/query?${qs}`;
}

/** Prometheus/Loki instant-vector response -> [{labels, value}] (value is a Number; NaN dropped). */
export function parseVector(json) {
  const result = json?.data?.result;
  if (!Array.isArray(result)) return [];
  const rows = [];
  for (const r of result) {
    const raw = Array.isArray(r?.value) ? r.value[1] : undefined;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    rows.push({ labels: { ...(r.metric || {}) }, value });
  }
  return rows.sort((a, b) => b.value - a.value);
}

export async function runQueries(http, dsUids, { hours = 6, queries = QUERIES, now = () => Date.now() } = {}) {
  const out = [];
  const nowSec = Math.floor(now() / 1000);
  for (const q of queries) {
    const expr = renderExpr(q.expr, hours);
    const entry = { id: q.id, section: q.section, title: q.title, kind: q.kind, expr, ok: false, rows: [], error: null };
    try {
      const res = await http.get(queryPath(dsUids[q.ds], q.ds, expr, nowSec));
      if (res.status === 200 && res.json?.status === 'success') {
        entry.ok = true;
        entry.rows = parseVector(res.json);
      } else {
        entry.error = `query failed (HTTP ${res.status})`;
      }
    } catch (e) {
      entry.error = e instanceof ApplyError ? 'query failed (Grafana unreachable)' : 'query failed';
    }
    out.push(entry);
  }
  return out;
}

export function formatValue(kind, v) {
  if (kind === 'ratio') return `${(v * 100).toFixed(2)}%`;
  if (kind === 'seconds') return v >= 1 ? `${v.toFixed(2)} s` : `${Math.round(v * 1000)} ms`;
  if (kind === 'bool') return v >= 1 ? 'yes' : 'NO';
  return Number.isInteger(v) ? String(v) : String(Math.round(v));
}

function labelText(labels) {
  const parts = Object.entries(labels).filter(([k]) => k !== '__name__').map(([k, v]) => `${k}=${v}`);
  return parts.length ? parts.join(', ') : '(total)';
}

/** Markdown digest. Pipes in label values are escaped so a label can never break the table. */
export function renderMarkdown(results, { hours, generatedAt, dsSource }) {
  const lines = [`# PawPi production health digest (last ${hours} h)`, '', `Generated ${generatedAt}. Datasources: ${dsSource}. Read-only.`];
  let section = null;
  for (const r of results) {
    if (r.section !== section) {
      section = r.section;
      lines.push('', `## ${section}`, '');
    }
    if (!r.ok) {
      lines.push(`- **${r.title}**: ${r.error}`);
      continue;
    }
    if (!r.rows.length) {
      lines.push(`- **${r.title}**: none`);
      continue;
    }
    if (r.rows.length === 1 && labelText(r.rows[0].labels) === '(total)') {
      lines.push(`- **${r.title}**: ${formatValue(r.kind, r.rows[0].value)}`);
      continue;
    }
    lines.push(`- **${r.title}**:`);
    for (const row of r.rows) lines.push(`  - ${labelText(row.labels).replace(/[|\n\r]/g, ' ')}: ${formatValue(r.kind, row.value)}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  lines.push('', failed ? `${failed} of ${results.length} queries failed.` : `All ${results.length} queries answered.`);
  return lines.join('\n') + '\n';
}

export async function main({ argv = process.argv.slice(2), env = process.env, out = (s) => process.stdout.write(s), err = (s) => process.stderr.write(`${s}\n`), now = () => Date.now() } = {}) {
  try {
    const opts = parseArgs(argv);
    if (opts.help) {
      out(`${USAGE}\n`);
      return EXIT.OK;
    }
    const token = env.GRAFANA_READ_TOKEN || env.GRAFANA_SA_TOKEN;
    if (!env.GRAFANA_URL || !token) {
      err('GRAFANA_URL and GRAFANA_READ_TOKEN must be set (Viewer service-account token). Nothing was queried.');
      return EXIT.CONFIG;
    }
    const http = createHttp({ baseUrl: env.GRAFANA_URL, token, allowWrite: READ_ONLY });
    const ds = await resolveReadDatasources(http, env);
    const results = await runQueries(http, ds, { hours: opts.hours, now });
    const text =
      opts.format === 'json'
        ? JSON.stringify({ hours: opts.hours, generatedAt: new Date(now()).toISOString(), results }, null, 2) + '\n'
        : renderMarkdown(results, { hours: opts.hours, generatedAt: new Date(now()).toISOString(), dsSource: ds.source });
    out(text);
    if (opts.out) fs.writeFileSync(opts.out, text);
    return results.every((r) => !r.ok) ? EXIT.GRAFANA : EXIT.OK;
  } catch (e) {
    if (e instanceof ApplyError) {
      err(`error: ${e.message}`);
      return e.code;
    }
    err(`unexpected error: ${e?.code || e?.name || 'Error'}`);
    return EXIT.GRAFANA;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().then((code) => process.exit(code));
}
