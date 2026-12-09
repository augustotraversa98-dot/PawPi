// @vitest-environment node
// scripts/observability/health-digest.mjs against a LOCAL mock Grafana (node:http, 127.0.0.1 only). Proves: only GET requests
// are ever made (writes are refused before any request), Loki queries are aggregates (no raw lines), the token never appears
// in output, a 403 on the datasource list falls back to the Grafana Cloud default uids, and one failing query never hides
// the others.
import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import { createHttp } from '../../../../../scripts/observability/apply-grafana.mjs';
import {
  DEFAULT_DS_UIDS,
  QUERIES,
  READ_ONLY,
  formatValue,
  main,
  parseArgs,
  parseVector,
  queryPath,
  renderExpr,
  renderMarkdown,
} from '../../../../../scripts/observability/health-digest.mjs';

const TOKEN = 'glsa_SECRET_test_token_value';
let server;

async function startGrafana({ listStatus = 200, failQuery = null } = {}) {
  const seen = [];
  server = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.url === '/api/datasources') {
      if (listStatus !== 200) return send(listStatus, { message: 'forbidden' });
      return send(200, [
        { uid: 'prom-uid', name: 'grafanacloud-pawpi-prom', type: 'prometheus' },
        { uid: 'loki-uid', name: 'grafanacloud-pawpi-logs', type: 'loki' },
      ]);
    }
    const u = new URL(req.url, 'http://x');
    const query = u.searchParams.get('query') || '';
    if (failQuery && query.includes(failQuery)) return send(400, { status: 'error', error: 'bad' });
    if (query.includes('pawpi_http_requests_total{status_class="5xx"}') && query.startsWith('topk')) {
      return send(200, { status: 'success', data: { resultType: 'vector', result: [{ metric: { route: '/api/pets/[id]' }, value: [1, '7'] }] } });
    }
    if (query.startsWith('sum(increase(pawpi_http_requests_total')) {
      return send(200, { status: 'success', data: { resultType: 'vector', result: [{ metric: {}, value: [1, '1234'] }] } });
    }
    return send(200, { status: 'success', data: { resultType: 'vector', result: [] } });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}

afterEach(async () => {
  if (server) await new Promise((r) => server.close(r));
  server = null;
});

function capture() {
  const o = { out: '', err: '' };
  return { o, out: (s) => (o.out += s), err: (s) => (o.err += `${s}\n`) };
}

describe('health-digest: read-only by construction', () => {
  it('the HTTP helper refuses every write before sending anything', () => {
    const h = createHttp({ baseUrl: 'http://127.0.0.1:1', token: TOKEN, allowWrite: READ_ONLY });
    expect(() => h.post('/api/ds/query', {})).toThrow(/allow-list/);
    expect(() => h.put('/api/dashboards/db', {})).toThrow(/allow-list/);
    expect(() => h.request('DELETE', '/api/datasources/1')).toThrow(/never allowed/);
  });

  it('every Loki query is an aggregate (never fetches raw lines with install/session ids)', () => {
    for (const q of QUERIES.filter((x) => x.ds === 'loki')) {
      expect(q.expr).toMatch(/^sum by \(/);
      expect(q.expr).toMatch(/count_over_time\(/);
    }
  });

  it('runs the whole digest with GET requests only and never prints the token', async () => {
    const g = await startGrafana();
    const c = capture();
    const code = await main({ argv: [], env: { GRAFANA_URL: g.url, GRAFANA_READ_TOKEN: TOKEN }, out: c.out, err: c.err, now: () => 1_700_000_000_000 });
    expect(code).toBe(0);
    expect(g.seen.every((r) => r.method === 'GET')).toBe(true);
    expect(g.seen.every((r) => r.auth === `Bearer ${TOKEN}`)).toBe(true);
    expect(g.seen.length).toBe(QUERIES.length + 1);
    expect(g.seen.some((r) => r.url.startsWith('/api/datasources/proxy/uid/prom-uid/api/v1/query?'))).toBe(true);
    expect(g.seen.some((r) => r.url.startsWith('/api/datasources/proxy/uid/loki-uid/loki/api/v1/query?'))).toBe(true);
    expect(c.o.out + c.o.err).not.toContain(TOKEN);
    expect(c.o.out).toContain('- **Requests**: 1234');
    expect(c.o.out).toContain('route=/api/pets/[id]: 7');
    expect(c.o.out).toContain(`All ${QUERIES.length} queries answered.`);
  });
});

describe('health-digest: degraded paths', () => {
  it('falls back to the Grafana Cloud default uids when the token may not list datasources', async () => {
    const g = await startGrafana({ listStatus: 403 });
    const c = capture();
    expect(await main({ argv: [], env: { GRAFANA_URL: g.url, GRAFANA_READ_TOKEN: TOKEN }, out: c.out, err: c.err })).toBe(0);
    expect(g.seen.some((r) => r.url.startsWith(`/api/datasources/proxy/uid/${DEFAULT_DS_UIDS.prometheus}/`))).toBe(true);
    expect(c.o.out).toContain('fallback (datasource list HTTP 403)');
  });

  it('a failing query is reported and the rest still run', async () => {
    const g = await startGrafana({ failQuery: 'pawpi_db_errors_total' });
    const c = capture();
    expect(await main({ argv: [], env: { GRAFANA_URL: g.url, GRAFANA_READ_TOKEN: TOKEN }, out: c.out, err: c.err })).toBe(0);
    expect(c.o.out).toContain('- **DB errors**: query failed (HTTP 400)');
    expect(c.o.out).toContain('1 of');
  });

  it('exits 2 without config and queries nothing', async () => {
    const c = capture();
    expect(await main({ argv: [], env: {}, out: c.out, err: c.err })).toBe(2);
    expect(c.o.err).toMatch(/Nothing was queried/);
  });
});

describe('health-digest: helpers', () => {
  it('parses args and rejects bad ones', () => {
    expect(parseArgs(['--hours', '24', '--format', 'json'])).toMatchObject({ hours: 24, format: 'json' });
    expect(() => parseArgs(['--hours', '0'])).toThrow();
    expect(() => parseArgs(['--format', 'xml'])).toThrow();
    expect(() => parseArgs(['--nope'])).toThrow();
  });

  it('renders the window, paths and values', () => {
    expect(renderExpr('rate(x[{W}]) / rate(y[{W}])', 6)).toBe('rate(x[6h]) / rate(y[6h])');
    expect(queryPath('a b', 'prometheus', 'up', 5)).toBe('/api/datasources/proxy/uid/a%20b/api/v1/query?query=up&time=5');
    expect(formatValue('ratio', 0.0123)).toBe('1.23%');
    expect(formatValue('seconds', 0.25)).toBe('250 ms');
    expect(formatValue('seconds', 2.5)).toBe('2.50 s');
    expect(formatValue('bool', 0)).toBe('NO');
    expect(formatValue('count', 3.6)).toBe('4');
  });

  it('drops NaN samples, sorts by value and escapes table-breaking label values', () => {
    const rows = parseVector({ data: { result: [{ metric: { a: '1' }, value: [0, 'NaN'] }, { metric: { a: 'x|y' }, value: [0, '2'] }, { metric: { a: 'z' }, value: [0, '5'] }] } });
    expect(rows.map((r) => r.value)).toEqual([5, 2]);
    const md = renderMarkdown([{ section: 'S', title: 'T', kind: 'count', ok: true, rows }], { hours: 6, generatedAt: 'now', dsSource: 'listed' });
    expect(md).toContain('a=x y: 2');
    expect(md).not.toContain('x|y');
  });
});
