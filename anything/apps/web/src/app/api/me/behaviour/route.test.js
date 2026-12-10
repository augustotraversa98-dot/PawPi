import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));

const post = (body) => POST(new Request("http://localhost/api/me/behaviour", { method: "POST", body: JSON.stringify(body) }));
const saved = (items, over = {}) => ({ surface: "quick_add", action: "saved", input: "voice", hour: 8, platform: "ios", items, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue({ user: { id: 11 } });
  sql.mockResolvedValue([{ ok: true }]);
});

describe("POST /api/me/behaviour", () => {
  it("401 without a session", async () => {
    auth.mockResolvedValueOnce(null);
    expect((await post(saved([{ type: "weight" }]))).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("400 for anything but quick_add / saved, or no items", async () => {
    expect((await post(saved([{ type: "weight" }], { action: "proposed" }))).status).toBe(400);
    expect((await post(saved([{ type: "weight" }], { surface: "booking" }))).status).toBe(400);
    expect((await post(saved([])))).toHaveProperty("status", 400);
    expect(sql).not.toHaveBeenCalled();
  });

  it("counts kept items by kind (one call per kind), reading only the kind of each item", async () => {
    const res = await post(
      saved([
        { type: "health_log", fields: { log_kind: "food", notes: "Mango ate chicken" } },
        { type: "health_log", fields: { log_kind: "food" } },
        { type: "routine", fields: { routine_kind: "medication", name: "Ibuprofen" } },
      ]),
    );
    expect(res.status).toBe(204);
    const calls = sql.mock.calls.map(([, ...v]) => v);
    expect(calls).toEqual([
      ["quick_add", "saved", "food", "voice", "ok", 8, "ios", 2],
      ["quick_add", "saved", "medication", "voice", "ok", 8, "ios", 1],
    ]);
    expect(JSON.stringify(sql.mock.calls)).not.toMatch(/Mango|Ibuprofen/);
  });

  it("caps a batch at 20 items", async () => {
    await post(saved(Array.from({ length: 50 }, () => ({ type: "weight" }))));
    expect(sql.mock.calls.map(([, ...v]) => v)).toEqual([["quick_add", "saved", "weight", "voice", "ok", 8, "ios", 20]]);
  });
});
