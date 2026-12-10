import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import OverviewConsole, { STRINGS, ageText } from "./OverviewConsole";

const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const ZERO = {
  new_users_24h: 0, new_users_7d: 0, new_users_30d: 0, seen_users_7d: 0, seen_users_30d: 0,
  posts_total: 0, posts_24h: 0, open_reports: 0, pending_business_requests: 0,
};

beforeEach(() => Object.defineProperty(window.navigator, "language", { value: "en-US", configurable: true }));
afterEach(() => vi.restoreAllMocks());

describe("OverviewConsole", () => {
  it("shows the real counts (zeros as 0) and 'none' when nothing is open", async () => {
    global.fetch = vi.fn(async () => jsonRes(200, { counts: ZERO, oldest_open_report_at: null }));
    render(<OverviewConsole />);
    expect(await screen.findByText(STRINGS.en.newUsers)).toBeInTheDocument();
    expect(screen.getAllByText("0").length).toBeGreaterThanOrEqual(5);
    expect(screen.getByText(STRINGS.en.none)).toBeInTheDocument();
    expect(screen.getByText(/PawPi records no other activity time/)).toBeInTheDocument();
  });

  it("403 → no access, 'unavailable' → not set up", async () => {
    global.fetch = vi.fn(async () => jsonRes(403, {}));
    const { unmount } = render(<OverviewConsole />);
    expect(await screen.findByText(STRINGS.en.noAccess)).toBeInTheDocument();
    unmount();
    global.fetch = vi.fn(async () => jsonRes(200, { unavailable: true }));
    render(<OverviewConsole />);
    expect(await screen.findByText(STRINGS.en.unavailable)).toBeInTheDocument();
  });

  it("shows pets by type from its own endpoint, even while the overview is not set up", async () => {
    global.fetch = vi.fn(async (url) =>
      url === "/api/admin/species"
        ? jsonRes(200, { species: [
            { species: "dog", pets: 48, owners: 40, new_pets_30d: 6, posts_30d: 90, active_routines: 70 },
            { species: "cat", pets: 3, owners: 3, new_pets_30d: 1, posts_30d: 2, active_routines: 1 },
          ] })
        : jsonRes(200, { unavailable: true }),
    );
    render(<OverviewConsole />);
    expect(await screen.findByText(STRINGS.en.byType)).toBeInTheDocument();
    expect(screen.getByText("Dogs")).toBeInTheDocument();
    expect(screen.getByText("Cats")).toBeInTheDocument();
    expect(screen.getByText("48")).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.unavailable)).toBeInTheDocument();
  });

  it("hides pets by type when its endpoint is not set up", async () => {
    global.fetch = vi.fn(async (url) =>
      url === "/api/admin/species" ? jsonRes(200, { unavailable: true }) : jsonRes(200, { counts: ZERO }),
    );
    render(<OverviewConsole />);
    expect(await screen.findByText(STRINGS.en.newUsers)).toBeInTheDocument();
    expect(screen.queryByText(STRINGS.en.byType)).toBeNull();
  });

  it("voice & privacy: meter, AssemblyAI credit and sharing counts from their own endpoint", async () => {
    global.fetch = vi.fn(async (url) =>
      url === "/api/admin/voice-usage"
        ? jsonRes(200, {
            voice: {
              provider: "assemblyai",
              today: { takes: 4, failed: 1, minutes: 2 },
              d7: { takes: 30, failed: 1, minutes: 20 },
              d30: { takes: 90, failed: 2, minutes: 70 },
              month: { takes: 77, failed: 2, minutes: 61.5 },
              byProvider: [{ provider: "assemblyai", takes: 77, failed: 2, minutes: 61.5 }],
              daily: [],
            },
            credits: { provider: "assemblyai", monthlyUsd: 1500, usdPerHour: 0.3, usedUsd: 0.31, percent: 0, hoursLeft: 4999, until: null },
            insights: { accounts: 50, sharingOff: 3, sharingOn: 47, changed30d: 5 },
          })
        : jsonRes(200, { counts: ZERO }),
    );
    render(<OverviewConsole />);
    expect(await screen.findByText(STRINGS.en.voiceTitle)).toBeInTheDocument();
    expect(screen.getAllByText("AssemblyAI").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("$0.31 of $1500")).toBeInTheDocument();
    expect(screen.getAllByText("61.5").length).toBe(2);
    expect(screen.getByText("47")).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.sharingChanged(5))).toBeInTheDocument();
  });

  it("voice & privacy before migration 0190: says not set up, never a sample number", async () => {
    global.fetch = vi.fn(async (url) =>
      url === "/api/admin/voice-usage"
        ? jsonRes(200, { voice: null, credits: null, voiceUnavailable: true, provider: null, insights: null, insightsUnavailable: true })
        : jsonRes(200, { counts: ZERO }),
    );
    render(<OverviewConsole />);
    expect(await screen.findByText(STRINGS.en.voiceUnavailable)).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.sharingUnavailable)).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.voiceProviderNone)).toBeInTheDocument();
  });

  it("ages read as minutes, hours, then days", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    expect(ageText("2026-12-03T11:45:00Z", STRINGS.en, now)).toBe("15 min");
    expect(ageText("2026-12-03T07:00:00Z", STRINGS.en, now)).toBe("5 h");
    expect(ageText("2026-11-28T12:00:00Z", STRINGS.es, now)).toBe("5 d");
    expect(ageText(null, STRINGS.en, now)).toBeNull();
  });

  it("EN and ES carry the same keys", () => {
    expect(Object.keys(STRINGS.es).sort()).toEqual(Object.keys(STRINGS.en).sort());
  });
});
