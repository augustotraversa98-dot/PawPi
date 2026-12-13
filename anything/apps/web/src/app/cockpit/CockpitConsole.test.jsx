import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import CockpitConsole, { STRINGS, TOOL_VARS, sinceText, usd } from "./CockpitConsole";

const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

const SERVER = { version: "616b03c", environment: "production", startedAt: new Date(Date.now() - 3 * 3600000).toISOString(), db: { ok: true, ms: 4 } };
const NOT_CONNECTED = {
  server: SERVER,
  posthog: { configured: false, link: "https://eu.posthog.com/project/395750/dashboard/1206050" },
  grafana: { configured: false, link: "https://pawpi.grafana.net/alerting/list" },
  cloudflare: { configured: false, link: "https://dash.cloudflare.com/" },
  links: [{ key: "posthog", url: "https://eu.posthog.com/project/395750/dashboard/1206050" }, { key: "anthropic", url: "https://console.anthropic.com/usage" }],
  tools_read_at: new Date().toISOString(),
};
const CONNECTED = {
  ...NOT_CONNECTED,
  posthog: {
    configured: true,
    link: NOT_CONNECTED.posthog.link,
    installs: { d1: 7, d7: 9, d30: 12, sessions7d: 14 },
    languages: [{ lang: "en", installs: 7 }, { lang: "es", installs: 1 }],
    activation: [{ step: "welcome_view", installs: 5, percent: 100 }, { step: "signup_or_oauth_start", installs: 2, percent: 40 }],
    claude: {
      calls24h: 3, calls7d: 20, cost24hUsd: 0.12, cost7dUsd: 1.5, costMonthUsd: 3.33, p95LatencyS: 6.1, errors7d: 1,
      byFeature: [{ feature: "smart_entry_parse", calls: 15, costUsd: 1.23, p95LatencyS: 5.6, errors: 1 }],
    },
  },
  grafana: {
    configured: true, link: NOT_CONNECTED.grafana.link,
    alerts: { firing: 1, pending: 0, ok: 14, error: 0, total: 15 },
    attention: [{ name: "DB down", state: "firing", severity: "P1" }],
  },
  cloudflare: { configured: true, link: "x", error: "unauthorized" },
};

function mockFetch(cockpit, extra = {}) {
  global.fetch = vi.fn(async (url) => {
    if (url.startsWith("/api/admin/cockpit")) return typeof cockpit === "number" ? jsonRes(cockpit, {}) : jsonRes(200, cockpit);
    if (url === "/api/admin/overview" && extra.overview) return jsonRes(200, extra.overview);
    if (url === "/api/admin/voice-usage" && extra.voice) return jsonRes(200, extra.voice);
    return jsonRes(404, {});
  });
}

beforeEach(() => Object.defineProperty(window.navigator, "language", { value: "en-US", configurable: true }));
afterEach(() => vi.restoreAllMocks());

describe("CockpitConsole", () => {
  it("with no tool keys: server health, 'not connected' with the variable to add, and every link", async () => {
    mockFetch(NOT_CONNECTED);
    render(<CockpitConsole />);
    expect(await screen.findByText(STRINGS.en.healthTitle)).toBeInTheDocument();
    expect(screen.getByText(/Version 616b03c/)).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.dbDetail(4))).toBeInTheDocument();
    expect(screen.getAllByText(STRINGS.en.notConnectedHint(TOOL_VARS.posthog)).length).toBe(2);
    expect(screen.getByText(STRINGS.en.notConnectedHint(TOOL_VARS.grafana))).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.tools.anthropic).closest("a")).toHaveAttribute("href", "https://console.anthropic.com/usage");
    expect(screen.getByText(STRINGS.en.tools.anthropic).closest("a")).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("with keys: usage, activation, Claude spend by feature, firing alerts; a refused key says so", async () => {
    mockFetch(CONNECTED, {
      overview: { counts: { new_users_24h: 2, new_users_7d: 5, new_users_30d: 9, open_reports: 1, pending_business_requests: 0 } },
      voice: { credits: { usedUsd: 12.5, monthlyUsd: 1500, percent: 0.8, hoursLeft: 4958 } },
    });
    render(<CockpitConsole />);
    expect(await screen.findByText(STRINGS.en.alertsFiring(1))).toBeInTheDocument();
    expect(screen.getByText("DB down")).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.steps.signup_or_oauth_start)).toBeInTheDocument();
    expect(screen.getByText("2 · 40%")).toBeInTheDocument();
    expect(screen.getByText("smart entry parse")).toBeInTheDocument();
    expect(screen.getByText(usd(3.33))).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.toolErrors.unauthorized)).toBeInTheDocument();
    expect(await screen.findByText(STRINGS.en.openReports)).toBeInTheDocument();
    expect(screen.getByText(`${usd(12.5)} / ${usd(1500)}`)).toBeInTheDocument();
  });

  it("403 → no access", async () => {
    mockFetch(403);
    render(<CockpitConsole />);
    expect(await screen.findByText(STRINGS.en.noAccess)).toBeInTheDocument();
  });

  it("EN and ES carry the same keys", () => {
    const keys = (o) => Object.keys(o).sort();
    expect(keys(STRINGS.es)).toEqual(keys(STRINGS.en));
    expect(keys(STRINGS.es.tools)).toEqual(keys(STRINGS.en.tools));
    expect(keys(STRINGS.es.steps)).toEqual(keys(STRINGS.en.steps));
    expect(sinceText(new Date(Date.now() - 3 * 3600000).toISOString(), STRINGS.en)).toBe("3 h");
  });
});
