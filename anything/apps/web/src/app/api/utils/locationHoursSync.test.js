import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/app/api/utils/sql", () => {
  const fn = vi.fn();
  fn.json = (v) => ({ __json: v });
  return { default: fn };
});
vi.mock("@/app/api/utils/requestContext", () => ({ withSavepoint: (f) => f() }));

import sql from "@/app/api/utils/sql";
import { windowsToHours, syncSingleLocationHours } from "./locationHoursSync";

const text = (i) => (sql.mock.calls[i]?.[0] ?? []).join(" ");

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("windowsToHours", () => {
  it("turns Mon–Fri 09–18 into the location hours shape, other days closed", () => {
    const windows = [0, 1, 2, 3, 4].map((weekday) => ({
      weekday,
      start_time: "09:00:00",
      end_time: "18:00:00",
      active: true,
    }));
    expect(windowsToHours(windows)).toEqual({
      mon: { open: "09:00", close: "18:00" },
      tue: { open: "09:00", close: "18:00" },
      wed: { open: "09:00", close: "18:00" },
      thu: { open: "09:00", close: "18:00" },
      fri: { open: "09:00", close: "18:00" },
      sat: "closed",
      sun: "closed",
    });
  });

  it("keeps a split day in order and skips paused windows", () => {
    const h = windowsToHours([
      { weekday: 0, start_time: "16:00:00", end_time: "20:00:00", active: true },
      { weekday: 0, start_time: "09:00:00", end_time: "13:00:00", active: true },
      { weekday: 1, start_time: "09:00:00", end_time: "13:00:00", active: false },
    ]);
    expect(h.mon).toEqual([
      { open: "09:00", close: "13:00" },
      { open: "16:00", close: "20:00" },
    ]);
    expect(h.tue).toBe("closed");
  });

  it("is null without any business hours", () => {
    expect(windowsToHours([])).toBeNull();
    expect(windowsToHours([{ weekday: 0, start_time: "09:00", end_time: "10:00", active: false }])).toBeNull();
  });
});

describe("syncSingleLocationHours", () => {
  it("rewrites the only location's hours from the business hours", async () => {
    sql
      .mockResolvedValueOnce([{ id: 9 }])
      .mockResolvedValueOnce([{ weekday: 5, start_time: "10:00:00", end_time: "12:00:00", active: true }])
      .mockResolvedValueOnce([{ id: 9, hours_json: "x" }]);
    expect(await syncSingleLocationHours(3)).toEqual({ id: 9, hours_json: "x" });
    expect(text(1)).toContain("location_id IS NULL");
    expect(text(2)).toContain("UPDATE provider_locations");
    const written = sql.mock.calls[2][1].__json;
    expect(written.sat).toEqual({ open: "10:00", close: "12:00" });
    expect(written.mon).toBe("closed");
  });

  it("leaves several locations alone", async () => {
    sql.mockResolvedValueOnce([{ id: 1 }, { id: 2 }]);
    expect(await syncSingleLocationHours(3)).toBeNull();
    expect(sql).toHaveBeenCalledTimes(1);
  });

  it("leaves the location alone when the business has no hours yet", async () => {
    sql.mockResolvedValueOnce([{ id: 1 }]).mockResolvedValueOnce([]);
    expect(await syncSingleLocationHours(3)).toBeNull();
    expect(sql).toHaveBeenCalledTimes(2);
  });

  it("never throws", async () => {
    sql.mockRejectedValueOnce(new Error("db down"));
    expect(await syncSingleLocationHours(3)).toBeNull();
  });
});
