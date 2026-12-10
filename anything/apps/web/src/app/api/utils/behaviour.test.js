import { describe, it, expect, vi, beforeEach } from "vitest";
import sql from "@/app/api/utils/sql";
import { countBy, localHour, quickAddCategory, readHour, recordBehaviour, resultBucket } from "./behaviour";

vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("behaviour helpers", () => {
  it("quickAddCategory: the kind for logs / routines / reminders, else the type", () => {
    expect(quickAddCategory({ type: "health_log", fields: { log_kind: "food" } })).toBe("food");
    expect(quickAddCategory({ type: "routine", fields: { routine_kind: "medication" } })).toBe("medication");
    expect(quickAddCategory({ type: "reminder", fields: { care_type: "flea_tick" } })).toBe("flea_tick");
    expect(quickAddCategory({ type: "reminder", fields: {} })).toBe("reminder");
    expect(quickAddCategory({ type: "vaccination", fields: { name: "Rabies" } })).toBe("vaccination");
    expect(quickAddCategory({ type: "health_log", fields: { log_kind: "Mango ate 200g" } })).toBe("health_log");
    expect(quickAddCategory({ type: "<script>" })).toBe("other");
    expect(quickAddCategory(null)).toBe("other");
  });

  it("resultBucket / readHour / countBy", () => {
    expect([0, 1, 2, 3, 9, 10, -1, undefined].map(resultBucket)).toEqual(["r0", "r1_2", "r1_2", "r3_9", "r3_9", "r10_plus", "r0", "r0"]);
    expect([0, 23, "7", 24, -1, "x", 1.5, null].map(readHour)).toEqual([0, 23, 7, null, null, null, null, null]);
    expect(countBy(["food", "walk", "food"])).toEqual({ food: 2, walk: 1 });
  });

  it("localHour reads the hour in the person's zone, null for a bad zone", () => {
    const at = new Date("2026-12-10T12:30:00Z");
    expect(localHour("America/Argentina/Buenos_Aires", at)).toBe(9);
    expect(localHour("Europe/Madrid", at)).toBe(13);
    expect(localHour("Not/AZone", at)).toBeNull();
    expect(localHour(null, at)).toBeNull();
  });
});

describe("recordBehaviour", () => {
  it("sends only coarse values to the database function and reports whether it counted", async () => {
    sql.mockResolvedValueOnce([{ ok: true }]);
    expect(await recordBehaviour({ surface: "search", action: "searched", category: "vet", input: "voice", outcome: "r0", hour: 9, platform: "ios" })).toBe(true);
    const [strings, ...values] = sql.mock.calls[0];
    expect(strings.join("?")).toMatch(/app_record_behaviour/);
    expect(values).toEqual(["search", "searched", "vet", "voice", "r0", 9, "ios", 1]);
  });

  it("drops odd values before they reach the database", async () => {
    sql.mockResolvedValueOnce([{ ok: true }]);
    await recordBehaviour({ surface: "quick_add", action: "saved", category: "Mango ate", input: "keyboard", hour: 30, platform: "pc", count: 500 });
    const [, ...values] = sql.mock.calls[0];
    expect(values).toEqual(["quick_add", "saved", null, null, "ok", null, null, 50]);
  });

  it("never throws: before 0193 (42883) silently, any other error logged without content", async () => {
    sql.mockRejectedValueOnce(Object.assign(new Error("fn"), { code: "42883" }));
    expect(await recordBehaviour({ surface: "search", action: "searched" })).toBe(false);
    expect(console.error).not.toHaveBeenCalled();
    sql.mockRejectedValueOnce(Object.assign(new Error("boom"), { code: "57014" }));
    expect(await recordBehaviour({ surface: "search", action: "searched" })).toBe(false);
    expect(console.error).toHaveBeenCalledWith("[behaviour] not counted:", "57014");
  });
});
