import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// POST /api/insights/refresh — cron-only rebuild of the anonymous aggregates (0182).

import { POST } from "./route";
import sql from "@/app/api/utils/sql";
import { monthsToRefresh } from "@/app/api/utils/insights";

vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/requestContext", () => ({ withTransaction: (fn) => fn() }));

const post = (headers = {}, body = undefined) =>
  POST(new Request("http://localhost/api/insights/refresh", { method: "POST", headers, body: body ? JSON.stringify(body) : undefined }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  process.env.CRON_SECRET = "s3cret";
});
afterEach(() => {
  delete process.env.CRON_SECRET;
});

describe("monthsToRefresh", () => {
  it("previous + current month, across a year boundary", () => {
    expect(monthsToRefresh(new Date("2027-01-03T00:00:00Z"))).toEqual(["2026-12-01", "2027-01-01"]);
  });
  it("one requested month; junk is ignored", () => {
    expect(monthsToRefresh(new Date("2026-12-09T00:00:00Z"), "2026-07")).toEqual(["2026-07-01"]);
    expect(monthsToRefresh(new Date("2026-12-09T00:00:00Z"), "2026-13")).toEqual(["2026-11-01", "2026-12-01"]);
  });
});

describe("POST /api/insights/refresh", () => {
  it("503 without CRON_SECRET, 401 with a wrong one; no query either way", async () => {
    delete process.env.CRON_SECRET;
    expect((await post({ "x-cron-secret": "x" })).status).toBe(503);
    process.env.CRON_SECRET = "s3cret";
    expect((await post({ "x-cron-secret": "nope" })).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("rebuilds each month and reports the cell counts", async () => {
    sql.mockResolvedValueOnce([{ n: 12 }]).mockResolvedValueOnce([{ n: 3 }]);
    const res = await post({ "x-cron-secret": "s3cret" }, { month: "2026-11" });
    expect(await res.json()).toEqual({ results: [{ month: "2026-11-01", cells: 12 }] });
    expect(sql.mock.calls[0].slice(1)).toEqual(["2026-11-01"]);
  });

  it("a clean no-op before 0182 is applied", async () => {
    sql.mockRejectedValueOnce(Object.assign(new Error("missing"), { code: "42883" }));
    const res = await post({ "x-cron-secret": "s3cret" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ skipped: "schema not applied" });
  });
});
