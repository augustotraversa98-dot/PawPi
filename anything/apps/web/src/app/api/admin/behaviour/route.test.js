import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET, readDays, summarizeBehaviour } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));

const req = (q = "") => new Request(`http://localhost/api/admin/behaviour${q}`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
  auth.mockResolvedValue({ user: { id: 42 } });
});

describe("GET /api/admin/behaviour", () => {
  it("403 for a non-admin", async () => {
    sql.mockResolvedValueOnce([{ is_admin: false }]);
    expect((await GET(req())).status).toBe(403);
  });

  it("before 0193: { unavailable: true }, never a 500", async () => {
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: false }]);
    expect(await (await GET(req())).json()).toEqual({ unavailable: true });
  });

  it("an admin gets the summary of the counters (empty = zeros, no sample values)", async () => {
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: true }]).mockResolvedValueOnce([]);
    const body = await (await GET(req("?days=7"))).json();
    expect(body.days).toBe(7);
    expect(body.quickAdd).toEqual({ proposed: 0, saved: 0, keptPercent: 0, voicePercent: 0, nothing: 0, failed: 0 });
    expect(body.topLogged).toEqual([]);
    expect(body.search.total).toBe(0);
  });
});

describe("readDays", () => {
  it.each([["7", 7], ["90", 90], ["0", 30], ["91", 30], ["abc", 30], [null, 30]])("%s -> %i", (v, n) => {
    expect(readDays(v)).toBe(n);
  });
});

describe("summarizeBehaviour", () => {
  const now = new Date("2026-12-10T15:00:00Z");
  const row = (over) => ({
    day: "2026-12-09",
    surface: "quick_add",
    action: "proposed",
    category: "food",
    input: "voice",
    outcome: "ok",
    part_of_day: "morning",
    platform: "ios",
    events: 1,
    ...over,
  });
  const rows = [
    row({ events: 6 }),
    row({ input: "text", events: 2, part_of_day: "evening" }),
    row({ category: "unsupported", input: "text", events: 2 }),
    row({ action: "saved", events: 5 }),
    row({ action: "saved", category: "walk", input: "text", events: 3, platform: "android" }),
    row({ action: "nothing", category: "none", outcome: "empty" }),
    row({ surface: "search", action: "searched", category: "vet", input: "voice", outcome: "r0", events: 4 }),
    row({ surface: "search", action: "searched", category: "vet", input: "text", outcome: "r3_9", events: 6 }),
    row({ surface: "booking", action: "booked", category: "vet", input: "tap", events: 2 }),
    row({ surface: "booking", action: "refused", category: "grooming", input: "tap", outcome: "refused" }),
    row({ surface: "reminder", action: "created", category: "medication", input: "unknown", events: 3 }),
    row({ surface: "history_edit", action: "edited", category: "none", events: 2 }),
    row({ surface: "history_edit", action: "edited", category: "none", outcome: "empty" }),
    // Outside the 30-day window: left out.
    row({ day: "2026-10-01", action: "saved", events: 100 }),
  ];
  const s = summarizeBehaviour(rows, now, 30);

  it("Quick add: proposed vs kept, voice share of proposals with a known input", () => {
    expect(s.quickAdd).toEqual({ proposed: 10, saved: 8, keptPercent: 80, voicePercent: 60, nothing: 1, failed: 0 });
    expect(s.topLogged).toEqual([
      { category: "food", count: 5, voice: 5 },
      { category: "walk", count: 3, voice: 0 },
    ]);
    expect(s.tried).toBe(2);
  });

  it("search: zero-result share per category and voice share", () => {
    expect(s.search).toEqual({
      total: 10,
      zeroPercent: 40,
      voicePercent: 40,
      byCategory: [{ category: "vet", count: 10, zeroPercent: 40 }],
    });
  });

  it("bookings, reminders and history edits", () => {
    expect(s.bookings).toEqual({
      booked: 2,
      refused: 1,
      byCategory: [
        { category: "vet", count: 2, refused: 0 },
        { category: "grooming", count: 0, refused: 1 },
      ],
    });
    expect(s.reminders).toEqual([{ category: "medication", count: 3 }]);
    expect(s.historyEdit).toEqual({ changed: 2, empty: 1, failed: 0 });
  });

  it("part of day, platforms and the daily series", () => {
    expect(s.partOfDay.find((p) => p.part === "evening").count).toBe(2);
    expect(s.partOfDay.reduce((a, p) => a + p.count, 0)).toBe(38);
    expect(s.platforms).toEqual([
      { platform: "ios", count: 35 },
      { platform: "android", count: 3 },
    ]);
    expect(s.daily).toEqual([
      { day: "2026-12-09", quick_add: 19, search: 10, booking: 3, reminder: 3, history_edit: 3 },
    ]);
  });
});
