// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readLoggedAt } from "./loggedAt";

const NOW = Date.parse("2026-12-09T15:00:00.000Z");

describe("readLoggedAt", () => {
  it("absent → null (the database's now())", () => {
    for (const raw of [undefined, null, ""]) expect(readLoggedAt(raw, NOW)).toEqual({ value: null });
  });
  it("a past ISO date-time within 2 years is kept, normalised to UTC", () => {
    expect(readLoggedAt("2026-12-07T08:00:00-03:00", NOW)).toEqual({ value: "2026-12-07T11:00:00.000Z" });
    expect(readLoggedAt("2026-12-09T15:05:00.000Z", NOW).value).toBe("2026-12-09T15:05:00.000Z"); // clock drift
  });
  it.each([["tomorrow"], ["2026-12-10"], [12345], ["2026-12-09T16:00:00Z"], ["2023-01-01T00:00:00Z"]])("%j → an error", (raw) => {
    expect(readLoggedAt(raw, NOW).error).toBeTruthy();
  });
});
