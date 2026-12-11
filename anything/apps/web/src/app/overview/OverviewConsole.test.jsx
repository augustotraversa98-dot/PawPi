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

  it("behaviour & patterns: kept share, voice share, what people log and look for, from its own endpoint", async () => {
    global.fetch = vi.fn(async (url) =>
      url === "/api/admin/behaviour?days=30"
        ? jsonRes(200, {
            days: 30,
            quickAdd: { proposed: 120, saved: 96, keptPercent: 80, voicePercent: 65, nothing: 7, failed: 1 },
            topLogged: [{ category: "food", count: 51, voice: 40 }, { category: "walk", count: 33, voice: 12 }],
            tried: 4,
            search: { total: 70, zeroPercent: 25.7, voicePercent: 30, byCategory: [{ category: "vet", count: 41, zeroPercent: 12.2 }] },
            bookings: { booked: 9, refused: 2, byCategory: [{ category: "grooming", count: 9, refused: 2 }] },
            reminders: [{ category: "medication", count: 14 }],
            historyEdit: { changed: 5, empty: 1, failed: 0 },
            partOfDay: [
              { part: "night", count: 0 }, { part: "morning", count: 200 }, { part: "afternoon", count: 80 },
              { part: "evening", count: 61 }, { part: "unknown", count: 0 },
            ],
            platforms: [{ platform: "ios", count: 300 }, { platform: "android", count: 41 }],
            daily: [],
          })
        : jsonRes(200, { counts: ZERO }),
    );
    render(<OverviewConsole />);
    expect(await screen.findByText(STRINGS.en.behaviourTitle)).toBeInTheDocument();
    expect(screen.getByText(`${STRINGS.en.qaKept(80, 96)} · ${STRINGS.en.qaVoice(65)}`)).toBeInTheDocument();
    expect(screen.getByText("Food")).toBeInTheDocument();
    expect(screen.getByText("Vet")).toBeInTheDocument();
    expect(screen.getByText("12.2%")).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.tried(4))).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.parts.morning)).toBeInTheDocument();
    expect(screen.queryByText(STRINGS.en.parts.night)).toBeNull();
  });

  it("behaviour & patterns before migration 0194, and with nothing counted yet: never a sample number", async () => {
    global.fetch = vi.fn(async (url) =>
      url === "/api/admin/behaviour?days=30" ? jsonRes(200, { unavailable: true }) : jsonRes(200, { counts: ZERO }),
    );
    const { unmount } = render(<OverviewConsole />);
    expect(await screen.findByText(STRINGS.en.behaviourUnavailable)).toBeInTheDocument();
    unmount();
    global.fetch = vi.fn(async (url) =>
      url === "/api/admin/behaviour?days=30"
        ? jsonRes(200, {
            days: 30,
            quickAdd: { proposed: 0, saved: 0, keptPercent: 0, voicePercent: 0, nothing: 0, failed: 0 },
            topLogged: [], tried: 0,
            search: { total: 0, zeroPercent: 0, voicePercent: 0, byCategory: [] },
            bookings: { booked: 0, refused: 0, byCategory: [] }, reminders: [],
            historyEdit: { changed: 0, empty: 0, failed: 0 },
            partOfDay: [{ part: "morning", count: 0 }], platforms: [], daily: [],
          })
        : jsonRes(200, { counts: ZERO }),
    );
    render(<OverviewConsole />);
    expect(await screen.findByText(STRINGS.en.behaviourEmpty)).toBeInTheDocument();
  });

  it("PawPi in numbers + 30-day bars from their own endpoint, even while the overview is not set up", async () => {
    const totals = {
      accounts_total: 99, accounts_banned: 1, pets_total: 55, posts_total: 54, businesses_total: 5,
      businesses_published: 4, businesses_verified: 5, directory_listings: 3627, bookings_total: 8, bookings_30d: 3, pending_claims: 0,
    };
    const daily = [
      { day: "2026-12-09", new_accounts: 2, new_pets: 1, new_posts: 0, new_bookings: 0 },
      { day: "2026-12-10", new_accounts: 4, new_pets: 0, new_posts: 3, new_bookings: 1 },
    ];
    global.fetch = vi.fn(async (url) =>
      url.startsWith("/api/admin/totals") ? jsonRes(200, { totals, daily, days: 30 }) : jsonRes(200, { unavailable: true }),
    );
    render(<OverviewConsole />);
    expect(await screen.findByText(STRINGS.en.totalsTitle)).toBeInTheDocument();
    expect(screen.getByText("3627")).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.bannedNote(1))).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.businessesNote(4, 5))).toBeInTheDocument();
    expect(screen.getByRole("img", { name: `${STRINGS.en.dailySeries.new_accounts}: ${STRINGS.en.dailyTotal(6)}` })).toBeInTheDocument();
    expect(screen.getByText("10/12: 4")).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.unavailable)).toBeInTheDocument();
  });

  it("hides PawPi in numbers when its endpoint is not set up (never a sample number)", async () => {
    global.fetch = vi.fn(async () => jsonRes(200, { unavailable: true }));
    render(<OverviewConsole />);
    expect(await screen.findByText(STRINGS.en.unavailable)).toBeInTheDocument();
    expect(screen.queryByText(STRINGS.en.totalsTitle)).toBeNull();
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
