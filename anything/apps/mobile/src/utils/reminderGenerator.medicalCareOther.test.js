// "Other" Medical Care items from the manual form have no due date: the chosen day (`startDate`), time (`times[0]`)
// and repeat (`frequency`) are the whole schedule. They never rang before, so what is already saved is treated
// differently from what is saved from now on:
//   • saved before (no `scheduleSavedAt`): weekly, monthly, one time and custom ring from their schedule; daily (the
//     form's preselected choice) stays silent until saved again; a missed one shows only on its own day;
//   • saved in the form from now on (`scheduleSavedAt`): every choice rings, and what was missed since that save shows.
// "Custom" asks for no interval, so it rings once.
import { generateRemindersFromRoutine, generateOverdueInstances } from "./reminderGenerator";
import { ROUTINE_TYPES } from "@/data/routinesData";

const NOW = new Date(2026, 5, 10, 8, 0, 0); // Wed 2026-06-10 08:00 local
const AFTERNOON = new Date(2026, 5, 10, 15, 0, 0);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
});

afterEach(() => jest.useRealTimers());

// The literal stored values, as the form has been saving them.
const saved = (extra) => ({
  id: "item1",
  type: "other",
  name: "Ear cleaning",
  frequency: "weekly",
  repeatInterval: "monthly",
  reminderTiming: "1w",
  times: ["09:00"],
  startDate: "2026-06-03",
  nextDue: "",
  reminderEnabled: true,
  ...extra,
});

const savedAt = (...parts) => new Date(...parts).toISOString();

const routine = (item) => ({
  id: "100",
  petId: "42",
  type: ROUTINE_TYPES.MEDICAL_CARE,
  isActive: true,
  notificationEnabled: true,
  createdAt: "2026-01-05T12:00:00.000Z",
  medicalCareItems: [item],
});

const upcoming = (item, days = 14) => generateRemindersFromRoutine(routine(item), days);
const overdue = (item) => generateOverdueInstances(routine(item), { lookbackDays: 30 });
const local = (r) => {
  const d = new Date(r.scheduledAt);
  return [d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];
};
const times = (list) => list.map(local).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
// The locked id form: the UTC date of the occurrence's local midnight.
const idOn = (month, day) => `reminder_100_item1_${new Date(2026, month - 1, day).toISOString().split("T")[0]}`;

describe('already saved "Other" items start reminding', () => {
  it("weekly: on the chosen day's weekday, at the chosen time", () => {
    const reminders = upcoming(saved({ times: ["18:30"] }));

    expect(reminders.map(local)).toEqual([[6, 10, 18, 30], [6, 17, 18, 30]]);
    expect(reminders.map((r) => r.id)).toEqual([idOn(6, 10), idOn(6, 17)]);
    expect(reminders[0]).toMatchObject({ type: "medical_care", careType: "other", title: "Ear cleaning" });
  });

  it("monthly: on the chosen day of the month", () => {
    expect(upcoming(saved({ frequency: "monthly", startDate: "2026-04-15" }), 70).map(local)).toEqual([
      [6, 15, 9, 0], [7, 15, 9, 0], [8, 15, 9, 0],
    ]);
  });

  it.each(["weekly", "monthly"])("%s: nothing before the chosen day", (frequency) => {
    const item = saved({ frequency, startDate: "2026-07-15" });

    expect(upcoming(item, 40).map(local)[0]).toEqual([7, 15, 9, 0]);
    expect(overdue(item)).toEqual([]);
  });

  it.each(["one_time", "custom"])("%s: once, on the chosen day and time", (frequency) => {
    const item = saved({ frequency, startDate: "2026-06-12", times: ["18:30"] });

    expect(upcoming(item, 230).map(local)).toEqual([[6, 12, 18, 30]]);
    expect(upcoming(item)[0].id).toBe(idOn(6, 12));
    expect(overdue(item)).toEqual([]);
  });

  it.each(["one_time", "custom"])("%s: nothing for a day already past", (frequency) => {
    const item = saved({ frequency, startDate: "2026-06-01" });

    expect(upcoming(item, 230)).toEqual([]);
    expect(overdue(item)).toEqual([]);
  });

  it("rings at 09:00 when no time is stored", () => {
    expect(upcoming(saved({ frequency: "one_time", startDate: "2026-06-12", times: [] })).map(local)).toEqual([[6, 12, 9, 0]]);
  });

  it.each([["daily"], [undefined]])("daily (%s) stays silent until saved again", (frequency) => {
    jest.setSystemTime(AFTERNOON);
    const item = saved({ frequency, startDate: "2026-06-01" });

    expect(upcoming(item)).toEqual([]);
    expect(overdue(item)).toEqual([]);
  });

  it.each([
    ["weekly", "2026-05-06"],
    ["monthly", "2026-05-10"],
    ["one_time", "2026-06-10"],
    ["custom", "2026-06-10"],
  ])("%s: only today's missed reminder shows, never a pile of older ones", (frequency, startDate) => {
    jest.setSystemTime(AFTERNOON);
    const missed = overdue(saved({ frequency, startDate }));

    expect(times(missed)).toEqual([[6, 10, 9, 0]]);
    expect(missed[0]).toMatchObject({ id: idOn(6, 10), status: "overdue" });
  });

  it("nothing when its reminder is switched off", () => {
    jest.setSystemTime(AFTERNOON);
    const item = saved({ reminderEnabled: false });

    expect(upcoming(item)).toEqual([]);
    expect(overdue(item)).toEqual([]);
  });

  it("nothing without a chosen day", () => {
    expect(upcoming(saved({ startDate: "" }))).toEqual([]);
    expect(overdue(saved({ startDate: "" }))).toEqual([]);
  });
});

describe('"Other" items saved in the form from now on', () => {
  it("daily rings every day from the chosen day", () => {
    const item = saved({ frequency: "daily", startDate: "2026-06-11", scheduleSavedAt: NOW.toISOString() });

    expect(upcoming(item, 3).map(local)).toEqual([[6, 11, 9, 0], [6, 12, 9, 0]]);
    expect(overdue(item)).toEqual([]);
  });

  it("daily: shows what was missed since the save, nothing older", () => {
    const item = saved({ frequency: "daily", startDate: "2026-01-05", scheduleSavedAt: savedAt(2026, 5, 7, 12) });

    expect(times(overdue(item))).toEqual([[6, 8, 9, 0], [6, 9, 9, 0]]);
  });

  it("weekly: shows what was missed since the save, nothing older", () => {
    const item = saved({ startDate: "2026-05-06", scheduleSavedAt: savedAt(2026, 4, 25, 12) });

    expect(times(overdue(item))).toEqual([[5, 27, 9, 0], [6, 3, 9, 0]]);
  });

  it.each(["one_time", "custom"])("%s: stays in the missed list after its day", (frequency) => {
    const item = saved({ frequency, startDate: "2026-06-05", scheduleSavedAt: savedAt(2026, 5, 1, 12) });

    expect(times(overdue(item))).toEqual([[6, 5, 9, 0]]);
  });

  it("saving something for a moment already past adds nothing", () => {
    jest.setSystemTime(AFTERNOON);
    const item = saved({ frequency: "one_time", startDate: "2026-06-10", scheduleSavedAt: AFTERNOON.toISOString() });

    expect(upcoming(item)).toEqual([]);
    expect(overdue(item)).toEqual([]);
  });
});

describe("what keeps its old behaviour", () => {
  it('an "Other" item with a due date (Quick add) still counts from the due date, not the start date', () => {
    const item = saved({ frequency: "one_time", startDate: "2026-06-01", times: ["18:30"], nextDue: "2026-06-12" });

    // At its own time: see reminderGenerator.quickAddOther.
    expect(upcoming(item).map(local)).toEqual([[6, 12, 18, 30]]);
  });

  it.each(["vaccine", "flea_tick", "deworming", "heartworm"])("%s without a due date still creates nothing", (type) => {
    jest.setSystemTime(AFTERNOON);
    const item = saved({ type, frequency: "weekly" });

    expect(upcoming(item)).toEqual([]);
    expect(overdue(item)).toEqual([]);
  });
});
