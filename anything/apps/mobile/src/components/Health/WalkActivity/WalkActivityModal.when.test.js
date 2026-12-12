// QA 2026-12-12 R2-12: a manual walk was always saved as "now", so this morning's walk could not be logged.
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
import { nowParts, walkStartIso } from "./WalkActivityModal";

describe("manual walk start time", () => {
  it("defaults to today and the current time, unchanged", () => {
    const parts = nowParts(new Date(2026, 11, 12, 8, 5));
    expect(parts).toEqual({ date: "2026-12-12", time: "08:05", changed: false });
  });

  it("sends nothing while the person kept 'now' (the server uses its own clock)", () => {
    expect(walkStartIso(nowParts())).toBeNull();
  });

  it("turns a picked local date + time into the matching instant", () => {
    const iso = walkStartIso({ date: "2026-12-12", time: "07:30", changed: true });
    expect(iso).toBe(new Date(2026, 11, 12, 7, 30).toISOString());
  });

  it("ignores an unreadable value", () => {
    expect(walkStartIso({ date: "", time: "07:30", changed: true })).toBeNull();
    expect(walkStartIso({ date: "2026-12-12", time: "", changed: true })).toBeNull();
    expect(walkStartIso(null)).toBeNull();
  });
});
