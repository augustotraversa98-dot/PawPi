import { describe, it, expect, vi } from "vitest";
import {
  cockpitConfig,
  readCockpit,
  readPosthog,
  readGrafana,
  readCloudflare,
  shapePosthog,
  shapeGrafana,
  shapeCloudflare,
  toolLinks,
  POSTHOG_QUERIES,
} from "./cockpit";

const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe("cockpitConfig", () => {
  it("defaults to PawPi's PostHog project and Grafana stack, and rejects odd values", () => {
    const cfg = cockpitConfig({ POSTHOG_APP_HOST: "http://evil.example", POSTHOG_PROJECT_ID: "1; drop", CLOUDFLARE_ZONE_ID: "nope" });
    expect(cfg.posthog.host).toBe("https://eu.posthog.com");
    expect(cfg.posthog.projectId).toBe("395750");
    expect(cfg.posthog.dashboardUrl).toBe("https://eu.posthog.com/project/395750/dashboard/1206050");
    expect(cfg.grafana.url).toBe("");
    expect(cfg.cloudflare.zoneId).toBe("");
  });
});

describe("tools without a key", () => {
  it("answer not configured, call nothing, and still give their link", async () => {
    const fetchImpl = vi.fn();
    const out = await readCockpit({ env: {}, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(out.posthog).toEqual({ configured: false, link: "https://eu.posthog.com/project/395750/dashboard/1206050" });
    expect(out.grafana.configured).toBe(false);
    expect(out.cloudflare.configured).toBe(false);
    expect(out.links.map((l) => l.key)).toContain("anthropic");
  });
});

describe("PostHog", () => {
  const cfg = cockpitConfig({ POSTHOG_PERSONAL_API_KEY: "phx_test" }).posthog;

  it("runs each HogQL query with the personal key against the project's query API", async () => {
    const fetchImpl = vi.fn(async () => res(200, { results: [] }));
    const out = await readPosthog(cfg, fetchImpl);
    expect(out.configured).toBe(true);
    expect(out.error).toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(Object.keys(POSTHOG_QUERIES).length);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://eu.posthog.com/api/projects/395750/query/");
    expect(init.headers.Authorization).toBe("Bearer phx_test");
    expect(JSON.parse(init.body).query.kind).toBe("HogQLQuery");
  });

  it("an empty project reads as zeros, never invented numbers", async () => {
    const out = await readPosthog(cfg, async () => res(200, { results: [] }));
    expect(out.installs).toEqual({ d1: 0, d7: 0, d30: 0, sessions7d: 0 });
    expect(out.claude.cost7dUsd).toBe(0);
    expect(out.claude.p95LatencyS).toBeNull();
    expect(out.activation.every((s) => s.installs === 0 && s.percent === 0)).toBe(true);
  });

  it("a refused key is one fixed code, never the key or upstream text", async () => {
    const out = await readPosthog(cfg, async () => res(401, { detail: "phx_test is invalid" }));
    expect(out).toEqual({ configured: true, link: cfg.dashboardUrl, error: "unauthorized" });
    expect(JSON.stringify(out)).not.toContain("phx_test");
  });

  it("a network failure is 'unreachable'", async () => {
    const out = await readPosthog(cfg, async () => {
      throw new TypeError("fetch failed: secret detail");
    });
    expect(out.error).toBe("unreachable");
  });

  it("shapes the answers: activation in funnel order against the welcome screen, cost rounded", () => {
    const out = shapePosthog({
      usage: [[3, 7, 12, 30]],
      languages: [["es", 9], ["en", 3], ["", 0]],
      activation: [["signup_or_oauth_start", 5], ["welcome_view", 10]],
      claude: [[4, 20, 0.123456, 1.5, 3.333, 6.04, 1]],
      claudeFeatures: [["smart_entry_parse", 15, 1.2345, 5.55, 1]],
    });
    expect(out.installs).toEqual({ d1: 3, d7: 7, d30: 12, sessions7d: 30 });
    expect(out.languages).toEqual([{ lang: "es", installs: 9 }, { lang: "en", installs: 3 }]);
    expect(out.activation[0]).toEqual({ step: "welcome_view", installs: 10, percent: 100 });
    expect(out.activation[1]).toEqual({ step: "signup_or_oauth_start", installs: 5, percent: 50 });
    expect(out.activation[2].installs).toBe(0);
    expect(out.claude).toMatchObject({ calls24h: 4, calls7d: 20, cost24hUsd: 0.12, cost7dUsd: 1.5, costMonthUsd: 3.33, p95LatencyS: 6, errors7d: 1 });
    expect(out.claude.byFeature).toEqual([{ feature: "smart_entry_parse", calls: 15, costUsd: 1.23, p95LatencyS: 5.6, errors: 1 }]);
  });
});

describe("Grafana", () => {
  it("counts rules by state and lists the ones firing first", () => {
    const out = shapeGrafana({
      data: {
        groups: [
          { rules: [
            { name: "API 5xx", state: "pending", health: "ok", labels: { severity: "P2" } },
            { name: "DB down", state: "firing", health: "ok", labels: { severity: "P1" } },
            { name: "Quiet", state: "inactive", health: "nodata" },
          ] },
        ],
      },
    });
    expect(out.alerts).toEqual({ firing: 1, pending: 1, ok: 1, error: 1, total: 3 });
    expect(out.attention.map((a) => a.name)).toEqual(["DB down", "API 5xx"]);
  });

  it("reads the rules with the viewer token", async () => {
    const fetchImpl = vi.fn(async () => res(200, { data: { groups: [] } }));
    expect((await readGrafana(cockpitConfig({ GRAFANA_READ_TOKEN: "glsa_x" }).grafana, fetchImpl)).configured).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    const out = await readGrafana(cockpitConfig({ GRAFANA_READ_TOKEN: "glsa_x", GRAFANA_URL: "https://stack.grafana.net" }).grafana, fetchImpl);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://stack.grafana.net/api/prometheus/grafana/api/v1/rules");
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe("Bearer glsa_x");
    expect(out).toMatchObject({ configured: true, alerts: { total: 0, firing: 0 } });
  });
});

describe("Cloudflare", () => {
  const zone = "0123456789abcdef0123456789abcdef";

  it("needs both the token and the zone", async () => {
    const fetchImpl = vi.fn();
    expect((await readCloudflare(cockpitConfig({ CLOUDFLARE_ANALYTICS_TOKEN: "t" }).cloudflare, fetchImpl)).configured).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sums 24 h of hourly groups into requests, cache share and 5xx share", async () => {
    const body = {
      data: { viewer: { zones: [{ httpRequests1hGroups: [
        { sum: { requests: 900, cachedRequests: 300, threats: 2, responseStatusMap: [{ edgeResponseStatus: 200, requests: 880 }, { edgeResponseStatus: 502, requests: 10 }, { edgeResponseStatus: 404, requests: 10 }] } },
        { sum: { requests: 100, cachedRequests: 0, threats: 0, responseStatusMap: [] } },
      ] }] } },
    };
    const fetchImpl = vi.fn(async () => res(200, body));
    const out = await readCloudflare(
      cockpitConfig({ CLOUDFLARE_ANALYTICS_TOKEN: "t", CLOUDFLARE_ZONE_ID: zone }).cloudflare,
      fetchImpl,
      new Date("2026-12-12T21:40:00Z"),
    );
    const sent = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(sent.variables).toEqual({ zone, since: "2026-12-11T21:00:00.000Z", until: "2026-12-12T21:00:00.000Z" });
    expect(out).toMatchObject({ requests24h: 1000, cachedPercent: 30, threats24h: 2, errors5xx24h: 10, errors5xxPercent: 1, errors4xx24h: 10 });
  });

  it("a GraphQL error answer is an error, not zeros", () => {
    expect(() => shapeCloudflare({ errors: [{ message: "x" }], data: null })).toThrow("upstream_error");
  });
});

describe("toolLinks", () => {
  it("opens PawPi's own Railway service when Railway's ids are present", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    const links = toolLinks(cockpitConfig({}), { RAILWAY_PROJECT_ID: id, RAILWAY_SERVICE_ID: id, RAILWAY_ENVIRONMENT_ID: id });
    expect(links.find((l) => l.key === "railway").url).toBe(`https://railway.com/project/${id}/service/${id}?environmentId=${id}`);
    expect(toolLinks(cockpitConfig({}), {}).find((l) => l.key === "railway").url).toBe("https://railway.com/dashboard");
  });
});
