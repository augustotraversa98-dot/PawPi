import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import sql from "@/app/api/utils/sql";
import { recordDemandSignal, voiceAllowedFor, voiceRequiresSharing } from "./insights";

vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("recordDemandSignal", () => {
  it("passes only coarse, validated fields", async () => {
    sql.mockResolvedValueOnce([{ ok: true }]);
    const ok = await recordDemandSignal({
      category: "vet", area: "Palermo", wantedDate: "2026-12-12", wantedPart: "morning",
      filters: ["has_slots", 5, "open_now"], resultCount: 4, platform: "ios",
    });
    expect(ok).toBe(true);
    expect(sql.mock.calls[0].slice(1)).toEqual(["vet", "Palermo", "2026-12-12", "morning", ["has_slots", "open_now"], 4, "ios"]);
  });

  it("refuses a bad category without querying; bad optional fields become null", async () => {
    expect(await recordDemandSignal({ category: "DROP TABLE x" })).toBe(false);
    expect(sql).not.toHaveBeenCalled();
    sql.mockResolvedValueOnce([{ ok: true }]);
    await recordDemandSignal({ category: "groomer", wantedDate: "tomorrow", wantedPart: "night", platform: "mac", resultCount: -3 });
    expect(sql.mock.calls[0].slice(1)).toEqual(["groomer", null, null, null, [], 0, null]);
  });

  it("never throws: a DB error is swallowed", async () => {
    sql.mockRejectedValueOnce(new Error("down"));
    expect(await recordDemandSignal({ category: "vet" })).toBe(false);
  });
});

describe("voiceAllowedFor", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("on by default: no choice yet = voice allowed; an opt-out = no voice", async () => {
    sql.mockResolvedValueOnce([]);
    expect(await voiceAllowedFor(7)).toBe(true);
    sql.mockResolvedValueOnce([{ opted_in: false }]);
    expect(await voiceAllowedFor(7)).toBe(false);
  });

  it("the server switch turns the link off without a query; a DB error fails open", async () => {
    vi.stubEnv("INSIGHTS_VOICE_REQUIRES_SHARING", "false");
    expect(voiceRequiresSharing()).toBe(false);
    expect(await voiceAllowedFor(7)).toBe(true);
    expect(sql).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
    sql.mockRejectedValueOnce(new Error("down"));
    expect(await voiceAllowedFor(7)).toBe(true);
  });
});
