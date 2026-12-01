// Which pending/shown notifications are REPEATING copies of each other. Every case runs on what a real iOS 26 simulator
// reported (utils/__fixtures__/iosPending.json, iosShown.json, captured by scripts/ios-notification-probe) so the
// code reads iOS's real shape, not an assumed one.
import pending from "./__fixtures__/iosPending.json";
import shown from "./__fixtures__/iosShown.json";
import {
  isRepeatingRequest,
  repeatingTimeKey,
  largestSameText,
  selectRepeatingCopies,
} from "./repeatingNotifications";

const byBody = (list, body) => list.filter((r) => r.content.body === body);
const NAMED = "A Mango le encantaría verte hoy 🐾";
const shownRequests = shown.map((n) => n.request);

describe("what iOS really reports", () => {
  it("a repeating daily nudge is a calendar trigger with repeats true and only hour and minute", () => {
    const daily = byBody(pending, NAMED)[0];
    expect(daily.trigger.type).toBe("calendar");
    expect(daily.trigger.repeats).toBe(true);
    expect(daily.trigger.dateComponents).toMatchObject({ hour: 10, minute: 0 });
    expect(daily.content.data).toEqual({});
  });

  it("a one-off alarm is a timeInterval trigger counted in seconds from when it was set", () => {
    const one = pending.find((r) => r.identifier.startsWith("reminder_1"));
    expect(one.trigger.type).toBe("timeInterval");
    expect(one.trigger.repeats).toBe(false);
    expect(typeof one.trigger.seconds).toBe("number");
  });
});

describe("isRepeatingRequest", () => {
  it("is true for repeating calendar triggers and false for one-off alarms (iOS shape)", () => {
    const repeating = pending.filter(isRepeatingRequest).map((r) => r.content.body);
    expect(repeating).toHaveLength(6); // 4 daily nudges + 2 stretch reminders
    expect(pending.filter((r) => !isRepeatingRequest(r))).toHaveLength(4);
  });

  it("understands the Android shapes and ignores repeating time intervals and junk", () => {
    expect(isRepeatingRequest({ trigger: { type: "daily", hour: 10, minute: 0 } })).toBe(true);
    expect(isRepeatingRequest({ trigger: { type: "weekly", weekday: 2, hour: 9, minute: 0 } })).toBe(true);
    expect(isRepeatingRequest({ trigger: { type: "calendar", repeats: false, dateComponents: { hour: 10, minute: 0 } } })).toBe(false);
    expect(isRepeatingRequest({ trigger: { type: "timeInterval", repeats: true, seconds: 3600 } })).toBe(false);
    for (const junk of [null, undefined, {}, { trigger: null }, { trigger: "x" }]) expect(isRepeatingRequest(junk)).toBe(false);
  });
});

describe("repeatingTimeKey", () => {
  it("ignores calendar, time zone and leap-month noise but not the time", () => {
    const a = { trigger: { type: "calendar", repeats: true, dateComponents: { hour: 10, minute: 0, calendar: null, timeZone: null, isLeapMonth: false } } };
    const b = { trigger: { type: "calendar", repeats: true, dateComponents: { hour: 10, minute: 0, calendar: "gregorian", timeZone: "GMT-3", isLeapMonth: false } } };
    const c = { trigger: { type: "calendar", repeats: true, dateComponents: { hour: 10, minute: 1 } } };
    expect(repeatingTimeKey(a)).toBe(repeatingTimeKey(b));
    expect(repeatingTimeKey(a)).not.toBe(repeatingTimeKey(c));
  });

  it("a daily trigger and the calendar trigger iOS reads it back as are the same time", () => {
    expect(repeatingTimeKey({ trigger: { type: "daily", hour: 10, minute: 0 } })).toBe(
      repeatingTimeKey({ trigger: { type: "calendar", repeats: true, dateComponents: { hour: 10, minute: 0 } } }),
    );
  });
});

describe("largestSameText", () => {
  it("counts only repeating notifications: ordinary reminders never mix in", () => {
    expect(largestSameText(pending.map((r) => r))).toBe(3); // 2 old daily copies + the current one
    expect(largestSameText(shownRequests)).toBe(2);
  });
  it("is 0 for nothing and never throws on junk", () => {
    expect(largestSameText([])).toBe(0);
    expect(largestSameText(null)).toBe(0);
    expect(largestSameText([null, {}, { content: null }])).toBe(0);
  });
});

describe("selectRepeatingCopies", () => {
  const ids = (list) => selectRepeatingCopies(list, { preferId: "pawpi-daily-return" });

  it("cancels every identical repeating copy but one, keeping the preferred id", () => {
    const cancel = ids(pending);
    const named = byBody(pending, NAMED);
    const legacy = named.filter((r) => r.identifier !== "pawpi-daily-return").map((r) => r.identifier);
    const stretch = byBody(pending, "Five minutes of stretching").map((r) => r.identifier);
    expect(cancel).toEqual(expect.arrayContaining(legacy));
    expect(cancel).not.toContain("pawpi-daily-return");
    expect(cancel.filter((id) => stretch.includes(id))).toHaveLength(1); // an unknown repeating shape is caught too
    expect(cancel).toHaveLength(3);
  });

  it("never selects one-off alarms, even two dogs' identical reminders", () => {
    const cancel = ids(pending);
    for (const r of pending.filter((x) => !isRepeatingRequest(x))) expect(cancel).not.toContain(r.identifier);
  });

  it("a different text or a different time is not a copy", () => {
    const generic = byBody(pending, "A tu mascota le encantaría verte hoy 🐾")[0];
    expect(ids(pending)).not.toContain(generic.identifier);
    const a = { identifier: "a", content: { title: "T", body: "B" }, trigger: { type: "calendar", repeats: true, dateComponents: { hour: 8, minute: 0 } } };
    const b = { identifier: "b", content: { title: "T", body: "B" }, trigger: { type: "calendar", repeats: true, dateComponents: { hour: 9, minute: 0 } } };
    expect(ids([a, b])).toEqual([]);
  });

  it("with no preferred id present it keeps the first of each group", () => {
    const two = byBody(pending, NAMED).filter((r) => r.identifier !== "pawpi-daily-return");
    expect(ids(two)).toEqual([two[1].identifier]);
  });

  it("is empty for nothing and never throws on junk", () => {
    expect(ids([])).toEqual([]);
    expect(ids(null)).toEqual([]);
    expect(ids([null, {}, { identifier: "x" }])).toEqual([]);
  });
});
