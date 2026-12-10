import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { GET, summarize } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));

const req = () => new Request("http://localhost/api/admin/voice-usage");

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
  auth.mockResolvedValue({ user: { id: 42 } });
  vi.stubEnv("ASSEMBLYAI_API_KEY", "");
  vi.stubEnv("DEEPGRAM_API_KEY", "");
  vi.stubEnv("ELEVENLABS_API_KEY", "");
  vi.stubEnv("ASSEMBLYAI_MONTHLY_CREDIT_USD", "");
  vi.stubEnv("ASSEMBLYAI_USD_PER_HOUR", "");
  vi.stubEnv("ASSEMBLYAI_CREDITS_UNTIL", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/admin/voice-usage", () => {
  it("403 for a non-admin", async () => {
    sql.mockResolvedValueOnce([{ is_admin: false }]);
    expect((await GET(req())).status).toBe(403);
  });

  it("before 0190: both parts unavailable, never a 500", async () => {
    sql
      .mockResolvedValueOnce([{ is_admin: true }])
      .mockResolvedValueOnce([{ ready: false }])
      .mockResolvedValueOnce([{ ready: false }]);
    const body = await (await GET(req())).json();
    expect(body).toMatchObject({ voice: null, voiceUnavailable: true, insights: null, insightsUnavailable: true });
  });

  it("insights: counts only, sharing on = accounts − sharing off", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "k");
    sql
      .mockResolvedValueOnce([{ is_admin: true }])
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValueOnce([{ accounts: "120", sharing_off: 9, changed_30d: "4" }]);
    const body = await (await GET(req())).json();
    expect(body.insights).toEqual({ accounts: 120, sharingOff: 9, sharingOn: 111, changed30d: 4 });
    expect(body.voice.provider).toBe("assemblyai");
    expect(body.voice.month).toEqual({ takes: 0, failed: 0, minutes: 0 });
  });
});

describe("summarize", () => {
  const now = new Date("2026-12-10T15:00:00Z");
  const rows = [
    { day: "2026-11-30", provider: "assemblyai", takes: 10, failed: 0, audio_seconds: "600" },
    { day: "2026-12-01", provider: "assemblyai", takes: 100, failed: 2, audio_seconds: "36000" },
    { day: "2026-12-10", provider: "assemblyai", takes: 5, failed: 1, audio_seconds: 120 },
    { day: "2026-12-10", provider: "deepgram", takes: 1, failed: 0, audio_seconds: 60 },
  ];

  it("today, this month and per provider; the credit estimate counts AssemblyAI only", () => {
    const s = summarize(rows, now, "assemblyai");
    expect(s.voice.today).toEqual({ takes: 6, failed: 1, minutes: 3 });
    expect(s.voice.month).toEqual({ takes: 106, failed: 3, minutes: 603 });
    expect(s.voice.d30.takes).toBe(116);
    expect(s.voice.byProvider).toEqual([
      { provider: "assemblyai", takes: 105, failed: 3, minutes: 602 },
      { provider: "deepgram", takes: 1, failed: 0, minutes: 1 },
    ]);
    // 602 min = 10.0333 h × $0.30
    expect(s.credits).toMatchObject({ monthlyUsd: 1500, usdPerHour: 0.3, usedUsd: 3.01, percent: 0.2, until: null });
    expect(s.credits.hoursLeft).toBe(4990);
  });

  it("the credit, price and end date are settings", () => {
    vi.stubEnv("ASSEMBLYAI_MONTHLY_CREDIT_USD", "100");
    vi.stubEnv("ASSEMBLYAI_USD_PER_HOUR", "1");
    vi.stubEnv("ASSEMBLYAI_CREDITS_UNTIL", "2027-12-10");
    const s = summarize(rows, now);
    expect(s.credits).toMatchObject({ monthlyUsd: 100, usdPerHour: 1, usedUsd: 10.03, percent: 10, until: "2027-12-10" });
  });
});
