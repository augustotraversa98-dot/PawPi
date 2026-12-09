import { normalizePostDate, getLocalPostDateString } from "./dateUtils";

// R4-3-02 (America/Argentina/Buenos_Aires, UTC-3 — jest.config.tz-negative.js). post_date is a DATE: the
// API driver sends it as that day's UTC midnight. Read in local time it became the day before here.
describe("normalizePostDate west of UTC", () => {
  it("keeps the calendar day of a UTC-midnight DATE value", () => {
    expect(normalizePostDate("2026-12-05T00:00:00.000Z")).toBe("2026-12-05");
    expect(normalizePostDate("2026-12-05T00:00:00Z")).toBe("2026-12-05");
    expect(normalizePostDate("2028-02-29T00:00:00.000Z")).toBe("2028-02-29");
  });
  it("leaves a bare date as it is", () => {
    expect(normalizePostDate("2026-12-05")).toBe("2026-12-05");
  });
  it("matches today's local day late in the evening (21:30 in Buenos Aires = 00:30 UTC next day)", () => {
    const evening = new Date(2026, 11, 5, 21, 30);
    expect(getLocalPostDateString(evening)).toBe("2026-12-05");
    expect(normalizePostDate("2026-12-05T00:00:00.000Z")).toBe(getLocalPostDateString(evening));
  });
  it("empty in, null out", () => {
    expect(normalizePostDate(null)).toBeNull();
    expect(normalizePostDate("")).toBeNull();
  });
});
