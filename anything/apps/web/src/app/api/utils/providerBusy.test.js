import { describe, it, expect, vi, beforeEach } from "vitest";

// utils/providerBusy — taken time for open-slot maths. Owners never see each other's bookings (RLS), so
// the ranges come from the DEFINER app_providers_busy_windows (0183) as time only.

import { loadProviderBusy } from "./providerBusy";
import sql from "@/app/api/utils/sql";

vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null }));

const text = (c) => (c?.[0] ?? []).join(" ");
const ROWS = [
  { provider_id: 1, start: "2026-12-12T12:00:00Z", end: "2026-12-12T13:00:00Z", staff_user_id: 11, source: "booking" },
  { provider_id: 1, start: "2026-12-12T13:00:00Z", end: "2026-12-12T14:00:00Z", staff_user_id: 12, source: "booking" },
  { provider_id: 1, start: "2026-12-12T15:00:00Z", end: "2026-12-12T16:00:00Z", staff_user_id: null, source: "calendar" },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("loadProviderBusy", () => {
  it("returns every booking and calendar block as time only", async () => {
    sql.mockResolvedValueOnce(ROWS);
    const busy = await loadProviderBusy([1], "2026-12-11", "2026-12-14");
    expect(text(sql.mock.calls[0])).toContain("app_providers_busy_windows");
    expect(busy).toEqual([
      { provider_id: 1, start: "2026-12-12T12:00:00.000Z", end: "2026-12-12T13:00:00.000Z" },
      { provider_id: 1, start: "2026-12-12T13:00:00.000Z", end: "2026-12-12T14:00:00.000Z" },
      { provider_id: 1, start: "2026-12-12T15:00:00.000Z", end: "2026-12-12T16:00:00.000Z" },
    ]);
  });

  it("a staff filter keeps that staff member's bookings + every calendar block", async () => {
    sql.mockResolvedValueOnce(ROWS);
    const busy = await loadProviderBusy([1], "a", "b", { staffUserId: 11 });
    expect(busy.map((b) => b.start)).toEqual(["2026-12-12T12:00:00.000Z", "2026-12-12T15:00:00.000Z"]);
  });

  it("bookingsOnly drops calendar blocks", async () => {
    sql.mockResolvedValueOnce(ROWS);
    const busy = await loadProviderBusy([1], "a", "b", { staffUserId: 12, bookingsOnly: true });
    expect(busy.map((b) => b.start)).toEqual(["2026-12-12T13:00:00.000Z"]);
  });

  it("before 0183: per-provider calendar read + the caller's visible bookings", async () => {
    sql.mockImplementation((strings) => {
      const s = (strings ?? []).join(" ");
      if (s.includes("app_providers_busy_windows")) {
        return Promise.reject(Object.assign(new Error("missing"), { code: "42883" }));
      }
      if (s.includes("app_provider_busy_windows")) {
        return Promise.resolve([{ provider_id: 1, start: "2026-12-12T15:00:00Z", end: "2026-12-12T16:00:00Z", source: "calendar" }]);
      }
      return Promise.resolve([{ provider_id: 1, start: "2026-12-12T12:00:00Z", end: "2026-12-12T13:00:00Z", staff_user_id: 11, source: "booking" }]);
    });
    const busy = await loadProviderBusy([1], "a", "b");
    expect(busy).toHaveLength(2);
  });

  it("other errors are not swallowed", async () => {
    sql.mockRejectedValueOnce(Object.assign(new Error("boom"), { code: "XX000" }));
    await expect(loadProviderBusy([1], "a", "b")).rejects.toThrow("boom");
  });

  it("no ids → no query", async () => {
    expect(await loadProviderBusy([], "a", "b")).toEqual([]);
    expect(sql).not.toHaveBeenCalled();
  });
});
