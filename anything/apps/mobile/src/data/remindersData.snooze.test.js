// Snooze rules (reminders & health audit, Dec 2026): one place decides when a snooze ends and which choices make sense.
import { snoozeUntilFor, snoozeOptionsAt, SNOOZE_OPTIONS } from "./remindersData";

const at = (h, m = 0) => new Date(2026, 5, 10, h, m, 0, 0);
const opt = (value) => SNOOZE_OPTIONS.find((o) => o.value === value);

describe("snoozeUntilFor", () => {
  test("minutes choices add that many minutes", () => {
    expect(snoozeUntilFor(opt(10), at(9)).getTime()).toBe(at(9, 10).getTime());
    expect(snoozeUntilFor(opt(30), at(9)).getTime()).toBe(at(9, 30).getTime());
    expect(snoozeUntilFor(opt(60), at(9)).getTime()).toBe(at(10).getTime());
  });

  test("'Tonight' is 20:00 today", () => {
    expect(snoozeUntilFor(opt("tonight"), at(9)).getTime()).toBe(at(20).getTime());
  });

  test("a late 'Tonight' tap never jumps to tomorrow night (it used to: later than 'Tomorrow')", () => {
    const until = snoozeUntilFor(opt("tonight"), at(21));
    expect(until.getTime()).toBe(at(22).getTime());
    expect(until < snoozeUntilFor(opt("tomorrow"), at(21))).toBe(true);
  });

  test("'Tomorrow' is 09:00 the next day, also across a month end", () => {
    const until = snoozeUntilFor(opt("tomorrow"), new Date(2026, 5, 30, 22, 0));
    expect(until.getTime()).toBe(new Date(2026, 6, 1, 9, 0).getTime());
  });

  test("an unknown value falls back to a short snooze instead of an invalid date", () => {
    const until = snoozeUntilFor({ value: "??" }, at(9));
    expect(until.getTime()).toBe(at(9, 10).getTime());
  });
});

describe("snoozeOptionsAt", () => {
  const values = (now) => snoozeOptionsAt(now).map((o) => o.value);

  test("morning: all five choices", () => {
    expect(values(at(9))).toEqual([10, 30, 60, "tonight", "tomorrow"]);
  });

  test("from 19:00 'Tonight' is left out; 'Tomorrow' stays", () => {
    expect(values(at(18, 59))).toContain("tonight");
    expect(values(at(19))).not.toContain("tonight");
    expect(values(at(23, 30))).toEqual([10, 30, 60, "tomorrow"]);
  });
});
