// @vitest-environment node
import { describe, it, expect, vi } from "vitest";

vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
import { localToday, nextDays } from "./openSlots.js";

describe("localToday / nextDays", () => {
  it("uses the business's own calendar day", () => {
    const now = new Date("2026-12-10T02:00:00Z"); // still Dec 9 in Buenos Aires (UTC-3)
    expect(localToday("America/Argentina/Buenos_Aires", now)).toBe("2026-12-09");
    expect(localToday("UTC", now)).toBe("2026-12-10");
    expect(localToday("Not/AZone", now)).toBe("2026-12-10");
  });
  it("lists consecutive days across a month end", () => {
    expect(nextDays("2026-12-30", 3)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
  });
});
