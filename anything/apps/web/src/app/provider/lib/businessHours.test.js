import { describe, it, expect } from "vitest";
import {
  openRangesByWeekday,
  closedBands,
  isOutsideHours,
  weekdayIndex,
  dateFromYmd,
} from "./businessHours";

const win = (weekday, start, end, active = true) => ({ weekday, start_time: start, end_time: end, active });

describe("business hours for the calendar", () => {
  it("groups active windows per weekday (0 = Monday), sorted; null when none", () => {
    const r = openRangesByWeekday([win(0, "16:00:00", "20:00:00"), win(0, "09:00", "13:00"), win(1, "09:00", "10:00", false)]);
    expect(r[0]).toEqual([{ start: 540, end: 780 }, { start: 960, end: 1200 }]);
    expect(r[1]).toEqual([]);
    expect(openRangesByWeekday([])).toBeNull();
  });

  it("finds the closed parts of the visible band", () => {
    expect(closedBands([{ start: 540, end: 1080 }], 420, 1200)).toEqual([
      { start: 420, end: 540 },
      { start: 1080, end: 1200 },
    ]);
    expect(closedBands([{ start: 540, end: 780 }, { start: 960, end: 1200 }], 420, 1200)).toEqual([
      { start: 420, end: 540 },
      { start: 780, end: 960 },
    ]);
    expect(closedBands([], 420, 1200)).toEqual([{ start: 420, end: 1200 }]);
  });

  it("knows when a time is outside the hours", () => {
    const r = openRangesByWeekday([win(0, "09:00", "18:00")]);
    const monday = dateFromYmd("2026-12-07");
    expect(weekdayIndex(monday)).toBe(0);
    expect(isOutsideHours(r, monday, 600, 630)).toBe(false);
    expect(isOutsideHours(r, monday, 1050, 1110)).toBe(true); // runs past 18:00
    expect(isOutsideHours(r, dateFromYmd("2026-12-12"), 600, 630)).toBe(true); // Saturday
    expect(isOutsideHours(null, monday, 0, 30)).toBe(false); // hours unknown
  });
});
