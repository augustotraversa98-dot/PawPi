import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// GET /api/services/available — "businesses with a FREE appointment on <day> near me". auth() and `sql`
// are mocked at the module boundary; the real slot maths (utils/availability + utils/openSlotSearch)
// runs against canned rows. Call order: 0 = candidates, then windows + busy (concurrent).

import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const req = (q = "") => new Request(`http://localhost/api/services/available?${q}`);
const text = (c) => (c?.[0] ?? []).join(" ");
const findCall = (needle) => sql.mock.calls.find((c) => text(c).includes(needle));

const BA = "America/Argentina/Buenos_Aires";
const provider = (id, extra = {}) => ({
  id,
  slug: `p-${id}`,
  name: `Vet ${id}`,
  time_zone: BA,
  avg_rating: null,
  review_count: 0,
  capabilities: ["vet"],
  lat: -34.6,
  lng: -58.4,
  address: "Av 1",
  hours_json: null,
  distance_km: id,
  ...extra,
});
// Saturday 2026-12-12 = weekday 5; 09:00-11:00 local in 60-min slots → 12:00Z and 13:00Z.
const satWindow = (provider_id) => ({ provider_id, weekday: 5, start_time: "09:00", end_time: "11:00", slot_minutes: 60 });

// Route the mocked sql by SQL text so the concurrent windows/busy calls can't swap.
function mockDb({ candidates = [], windows = [], busy = [] } = {}) {
  sql.mockImplementation((strings) => {
    const s = (strings ?? []).join(" ");
    if (s.includes("FROM providers p")) return Promise.resolve(candidates);
    if (s.includes("FROM provider_availability")) return Promise.resolve(windows);
    if (s.includes("app_providers_busy_windows")) return Promise.resolve(busy);
    return Promise.resolve([]);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T16:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("GET /api/services/available", () => {
  it("401 without a session", async () => {
    auth.mockResolvedValue(null);
    const res = await GET(req("date=2026-12-12"));
    expect(res.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("400 on a missing or bad date", async () => {
    auth.mockResolvedValue(SESSION);
    expect((await GET(req())).status).toBe(400);
    expect((await GET(req("date=12/12/2026"))).status).toBe(400);
    expect(sql).not.toHaveBeenCalled();
  });

  it("returns only providers with an open slot, with their next slots", async () => {
    auth.mockResolvedValue(SESSION);
    mockDb({
      candidates: [provider(1), provider(2)],
      windows: [satWindow(1), satWindow(2)],
      // provider 2 is fully booked (both slots busy)
      busy: [
        { provider_id: 2, start: "2026-12-12T12:00:00Z", end: "2026-12-12T14:00:00Z" },
        { provider_id: 1, start: "2026-12-12T12:00:00Z", end: "2026-12-12T12:01:00Z" },
      ],
    });
    const res = await GET(req("date=2026-12-12&category=vet&lat=-34.6&lng=-58.4"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items.map((i) => i.id)).toEqual([1]);
    expect(body.items[0]).toMatchObject({
      type: "provider",
      slug: "p-1",
      time_zone: BA,
      open_slot_count: 1,
      next_slots: [{ start: "2026-12-12T13:00:00.000Z", end: "2026-12-12T14:00:00.000Z" }],
    });
    // the capability + weekday filters are bound, never interpolated
    const cand = findCall("FROM providers p");
    expect(cand.slice(1)).toContainEqual(["vet"]);
    expect(cand.slice(1)).toContainEqual([5]);
  });

  it("place-only categories → empty, no query", async () => {
    auth.mockResolvedValue(SESSION);
    mockDb();
    const res = await GET(req("date=2026-12-12&category=cafe"));
    expect((await res.json()).items).toEqual([]);
    expect(sql).not.toHaveBeenCalled();
  });

  it("without geo sorts by the soonest open slot", async () => {
    auth.mockResolvedValue(SESSION);
    const lateWindow = { provider_id: 1, weekday: 5, start_time: "15:00", end_time: "16:00", slot_minutes: 60 };
    mockDb({
      candidates: [provider(1, { distance_km: null }), provider(2, { distance_km: null })],
      windows: [lateWindow, satWindow(2)],
    });
    const body = await (await GET(req("date=2026-12-12"))).json();
    expect(body.items.map((i) => i.id)).toEqual([2, 1]);
  });

  it("part=evening keeps only evening slots", async () => {
    auth.mockResolvedValue(SESSION);
    mockDb({ candidates: [provider(1)], windows: [satWindow(1)] });
    const body = await (await GET(req("date=2026-12-12&part=evening"))).json();
    expect(body.items).toEqual([]);
  });

  it("at=10:00 keeps only the 10 o'clock slot (provider-local); a bad at is ignored", async () => {
    auth.mockResolvedValue(SESSION);
    mockDb({ candidates: [provider(1)], windows: [satWindow(1)] });
    const at10 = await (await GET(req("date=2026-12-12&at=10:00"))).json();
    expect(at10.items[0].next_slots.map((s) => s.start)).toEqual(["2026-12-12T13:00:00.000Z"]);
    const bad = await (await GET(req("date=2026-12-12&at=10am"))).json();
    expect(bad.items[0].next_slots).toHaveLength(2);
  });

  it("falls back to the per-provider busy read before 0183 is applied", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockImplementation((strings) => {
      const s = (strings ?? []).join(" ");
      if (s.includes("FROM providers p")) return Promise.resolve([provider(1)]);
      if (s.includes("FROM provider_availability")) return Promise.resolve([satWindow(1)]);
      if (s.includes("app_providers_busy_windows")) {
        return Promise.reject(Object.assign(new Error("function does not exist"), { code: "42883" }));
      }
      if (s.includes("app_provider_busy_windows")) {
        return Promise.resolve([{ provider_id: 1, start: "2026-12-12T12:00:00Z", end: "2026-12-12T13:00:00Z" }]);
      }
      return Promise.resolve([]); // visible bookings
    });
    const body = await (await GET(req("date=2026-12-12"))).json();
    expect(body.items[0].next_slots.map((s) => s.start)).toEqual(["2026-12-12T13:00:00.000Z"]);
  });

  it("records one anonymous demand signal: no search text, no coordinates, no user id", async () => {
    auth.mockResolvedValue(SESSION);
    mockDb({ candidates: [provider(1)], windows: [satWindow(1)] });
    await GET(req("date=2026-12-12&category=vet&part=morning&lat=-34.6&lng=-58.4&q=secret%20name&area=Palermo&platform=ios"));
    const call = findCall("app_record_demand_signal");
    expect(call).toBeTruthy();
    expect(text(call)).toContain("insights_consents"); // opted-out owners are skipped
    const values = call.slice(1);
    expect(values).toEqual(["vet", "Palermo", "2026-12-12", "morning", ["has_slots", "near_me", "name_query"], 1, "ios"]);
    expect(JSON.stringify(values)).not.toMatch(/secret|34\.6|42/);
  });

  it("a failing demand signal never fails the search", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockImplementation((strings) => {
      const s = (strings ?? []).join(" ");
      if (s.includes("app_record_demand_signal")) return Promise.reject(Object.assign(new Error("nope"), { code: "42883" }));
      if (s.includes("FROM providers p")) return Promise.resolve([provider(1)]);
      if (s.includes("FROM provider_availability")) return Promise.resolve([satWindow(1)]);
      return Promise.resolve([]);
    });
    const res = await GET(req("date=2026-12-12"));
    expect(res.status).toBe(200);
    expect((await res.json()).items).toHaveLength(1);
  });
});
