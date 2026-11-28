// What the MANUAL Medical Care forms save, run through the generator. The forms store values the generator used to
// ignore, and routines with those values are already on people's accounts:
//   • the vaccine form has no repeat control, so `frequency` stays on the item default, "daily";
//   • the flea/tick, deworming and heartworm form saves its "Repeat interval" as `repeatInterval`, while `frequency`
//     stays "daily";
//   • the "Other" form can save `frequency: "one_time"`.
// Items are written here as the literal stored values, so a later change to the form defaults cannot hide a regression
// for data that is already saved.
import { generateRemindersFromRoutine, generateOverdueInstances } from "./reminderGenerator";
import { defaultItemFor } from "@/components/Health/Reminders/MedicalCareRoutineModal";
import { ROUTINE_TYPES } from "@/data/routinesData";

const NOW = new Date(2026, 5, 10, 8, 0, 0); // Wed 2026-06-10 08:00 local

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
});

afterEach(() => jest.useRealTimers());

const storedItem = (type, extra) => ({
  id: "item1",
  type,
  name: "Item",
  frequency: "daily",
  repeatInterval: "monthly",
  reminderTiming: "1w",
  times: ["09:00"],
  startDate: "2026-01-05",
  nextDue: "",
  reminderEnabled: true,
  ...extra,
});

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
  return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()];
};
// The id every recurring path has always produced for a 09:00 trigger on that day.
const idAt = (y, m, d) => `reminder_100_item1_${new Date(y, m - 1, d, 9).toISOString().split("T")[0]}`;

describe("manual vaccine items remind once, for their due date", () => {
  it("what the form saves today: nothing ten months ahead of the due date", () => {
    const item = { ...defaultItemFor("vaccine"), name: "Rabies", nextDue: "2027-04-10" };

    expect(upcoming(item)).toEqual([]);
    expect(generateOverdueInstances({ ...routine(item), createdAt: NOW.toISOString() })).toEqual([]);
  });

  it("an already saved item emits no daily upcoming or overdue reminders", () => {
    const item = storedItem("vaccine", { nextDue: "2027-04-10" });

    expect(upcoming(item)).toEqual([]);
    expect(overdue(item)).toEqual([]);
  });

  it("fires one time, with the chosen lead, when the date comes into range", () => {
    const reminders = upcoming(storedItem("vaccine", { nextDue: "2026-06-24" }));

    expect(reminders.map(local)).toEqual([[2026, 6, 17, 9]]);
    // Same id the same day had before, so a dismissal or a "given" log for it still matches.
    expect(reminders[0].id).toBe(idAt(2026, 6, 17));
  });

  it("shows one overdue instance after a recent due date, not one per day", () => {
    const missed = overdue(storedItem("vaccine", { nextDue: "2026-06-05", reminderTiming: "on_due" }));

    expect(missed.map(local)).toEqual([[2026, 6, 5, 9]]);
    expect(missed[0].id).toBe(idAt(2026, 6, 5));
    expect(upcoming(storedItem("vaccine", { nextDue: "2026-06-05", reminderTiming: "on_due" }))).toEqual([]);
  });

  it("a vaccine saved with an explicit daily repeat (Quick add) stays daily", () => {
    const item = storedItem("vaccine", { nextDue: "2026-06-10", repeatInterval: "daily", reminderTiming: "on_due" });

    expect(upcoming(item, 2).map(local)).toEqual([[2026, 6, 10, 9], [2026, 6, 11, 9]]);
  });
});

describe.each(["flea_tick", "deworming", "heartworm"])("manual %s items follow their repeat interval", (type) => {
  it.each([
    ["monthly", [[2026, 6, 15, 9], [2026, 7, 15, 9], [2026, 8, 15, 9], [2026, 9, 15, 9], [2026, 10, 15, 9], [2026, 11, 15, 9], [2026, 12, 15, 9], [2027, 1, 15, 9]]],
    ["every_3_months", [[2026, 6, 15, 9], [2026, 9, 15, 9], [2026, 12, 15, 9]]],
    ["every_6_months", [[2026, 6, 15, 9], [2026, 12, 15, 9]]],
    ["yearly", [[2026, 6, 15, 9]]],
  ])("%s", (repeatInterval, expected) => {
    expect(upcoming(storedItem(type, { nextDue: "2026-06-15", repeatInterval }), 230).map(local)).toEqual(expected);
  });

  it("overdue follows the interval too", () => {
    const missed = overdue(storedItem(type, { nextDue: "2026-06-05" }));

    expect(missed.map(local)).toEqual([[2026, 6, 5, 9]]);
    expect(missed[0].id).toBe(idAt(2026, 6, 5));
  });

  it('"custom" has no interval to follow: one reminder on the next due date', () => {
    const item = storedItem(type, { nextDue: "2026-06-15", repeatInterval: "custom" });

    expect(upcoming(item, 230).map(local)).toEqual([[2026, 6, 15, 9]]);
    expect(overdue(item)).toEqual([]);
  });

  it("what the form saves with its preselected interval is monthly", () => {
    const item = { ...defaultItemFor(type), name: "Nexgard", nextDue: "2026-06-15" };

    expect(upcoming(item, 40).map(local)).toEqual([[2026, 6, 15, 9], [2026, 7, 15, 9]]);
  });
});

describe("the repeat chosen last in the editor wins", () => {
  it("a Quick add weekly preventive changed to every 3 months in the editor", () => {
    const item = storedItem("flea_tick", { nextDue: "2026-06-15", frequency: "weekly", repeatInterval: "every_3_months" });

    expect(upcoming(item, 40).map(local)).toEqual([[2026, 6, 15, 9]]);
  });
});

describe('"Other" items', () => {
  it("an intentionally daily item with a due date stays daily", () => {
    const item = storedItem("other", { nextDue: "2026-06-10" });

    expect(upcoming(item, 2).map(local)).toEqual([[2026, 6, 10, 9], [2026, 6, 11, 9]]);
  });

  it('"one_time" with a due date fires once, not every day', () => {
    const item = storedItem("other", { nextDue: "2026-06-12", frequency: "one_time" });

    expect(upcoming(item).map(local)).toEqual([[2026, 6, 12, 9]]);
  });
});
