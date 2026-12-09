// Malformed stored routine data (QA 2026-12-04: production wellness routine 37 keeps its items as an
// OBJECT { day, time, frequency }) must never crash a reader. Every reader of a routine's list fields —
// card summary, next-reminder preview, reminder generator, overdue list — reads it as "no items"... except the one
// legacy wellness shape { day, time, frequency }, which reads as the single General check it describes (TestFlight
// 1.0.7: Mango's "Wellness check · 1 routine" section opened to nothing).
import {
  asItemList,
  asTimeList,
  asDayList,
  normalizeRoutineShape,
  legacyWellnessScheduleToItems,
  isRoutineEmpty,
} from "./routineShape";
import { getScheduleSummary, getNextReminderPreview, ROUTINE_TYPES } from "@/data/routinesData";
import { generateRemindersFromRoutine, generateOverdueInstances } from "./reminderGenerator";

const OBJECT_SCHEDULE = { day: "monday", time: "09:00", frequency: "weekly" };
const BAD_VALUES = [OBJECT_SCHEDULE, "not json", '[{"time":"08:00"}]', 42, true, [null, 3, "x"]];

const base = { id: "37", petId: "1", isActive: true, notificationEnabled: true, title: "Wellness" };
const FIELD_BY_TYPE = {
  [ROUTINE_TYPES.WELLNESS_CHECK]: "wellnessCheckItems",
  [ROUTINE_TYPES.MEDICAL_CARE]: "medicalCareItems",
  [ROUTINE_TYPES.FEEDING]: "meals",
  [ROUTINE_TYPES.WALK]: "walks",
  [ROUTINE_TYPES.PHOTO_CHECK]: "photoCheckSchedule",
};

describe("routineShape helpers", () => {
  test("asItemList keeps only plain objects; strings (double-encoded JSON) read as empty", () => {
    expect(asItemList(OBJECT_SCHEDULE)).toEqual([]);
    expect(asItemList(null)).toEqual([]);
    expect(asItemList([null, { a: 1 }, "x", [1]])).toEqual([{ a: 1 }]);
    expect(asItemList('[{"checkType":"general"}]')).toEqual([]);
    expect(asItemList("[broken")).toEqual([]);
  });

  test("asTimeList / asDayList", () => {
    expect(asTimeList("09:00")).toEqual(["09:00"]);
    expect(asTimeList(["08:00", null, 5, ""])).toEqual(["08:00"]);
    expect(asTimeList({ time: "09:00" })).toEqual([]);
    expect(asDayList([0, "3", 7, -1, "x", 2.5, 6])).toEqual([0, 3, 6]);
    expect(asDayList({ day: "monday" })).toEqual([]);
  });

  test("a clean routine is returned as the same object (no needless copies)", () => {
    const r = { ...base, type: "walk", walks: [{ time: "08:00" }], times: ["08:00"], days: [1] };
    expect(normalizeRoutineShape(r)).toBe(r);
  });

  test("absent fields stay absent; the input is never mutated", () => {
    const r = { ...base, type: "wellness_check", wellnessCheckItems: { foo: 1 } };
    const out = normalizeRoutineShape(r);
    expect(out.wellnessCheckItems).toEqual([]);
    expect("meals" in out).toBe(false);
    expect(r.wellnessCheckItems).toEqual({ foo: 1 });
  });

  test("the legacy wellness schedule object reads as one General check; the input is never mutated", () => {
    const r = { ...base, type: "wellness_check", wellnessCheckItems: OBJECT_SCHEDULE };
    const out = normalizeRoutineShape(r);
    expect(out.wellnessCheckItems).toEqual([
      expect.objectContaining({
        id: "wellness_general_legacy_37",
        checkType: "general",
        frequency: "weekly",
        preferredTime: "09:00",
        preferredDay: 0,
        days: [0],
        reminderEnabled: true,
      }),
    ]);
    // Idempotent: normalizing the result again changes nothing.
    expect(normalizeRoutineShape(out)).toBe(out);
    expect("meals" in out).toBe(false);
    expect(r.wellnessCheckItems).toBe(OBJECT_SCHEDULE);
  });
});

describe("legacyWellnessScheduleToItems", () => {
  test("Mango's row: { day: 'sun', time: '10:00', frequency: 'weekly' } → Sunday (index 6) at 10:00", () => {
    const [item] = legacyWellnessScheduleToItems({ day: "sun", time: "10:00", frequency: "weekly" }, "37");
    expect(item).toMatchObject({ checkType: "general", preferredDay: 6, days: [6], preferredTime: "10:00" });
  });
  test("day names, numbers and a missing day", () => {
    expect(legacyWellnessScheduleToItems({ day: "Wednesday", time: "8:30", frequency: "weekly" }, 1)[0]).toMatchObject({
      preferredDay: 2,
      preferredTime: "08:30",
    });
    expect(legacyWellnessScheduleToItems({ day: 4, time: "08:00", frequency: "weekly" }, 1)[0].days).toEqual([4]);
    expect(legacyWellnessScheduleToItems({ time: "08:00", frequency: "daily" }, 1)[0].days).toEqual([]);
  });
  test("anything else is not that shape", () => {
    for (const v of [null, [], "x", { day: "sun" }, { time: "25:00", frequency: "weekly" }, { time: "10:00" }]) {
      expect(legacyWellnessScheduleToItems(v, 1)).toBeNull();
    }
  });
});

describe("isRoutineEmpty (no card → not counted in the Routines list)", () => {
  const off = { reminderEnabled: false };
  test.each([
    ["walk", { walks: [] }, true],
    ["walk", { walks: [off] }, true],
    ["walk", { walks: [{ time: "08:00" }] }, false],
    ["feeding", { meals: [off] }, true],
    ["feeding", { meals: [{ time: "08:00" }] }, false],
    ["wellness_check", { wellnessCheckItems: [] }, true],
    ["wellness_check", { wellnessCheckItems: [{ checkType: "weight", ...off }] }, true],
    ["wellness_check", { wellnessCheckItems: "[broken" }, true],
    ["wellness_check", { wellnessCheckItems: OBJECT_SCHEDULE }, false],
    ["photo_check", { photoCheckSchedule: null }, true],
    ["photo_check", { bodyArea: "ears", notificationEnabled: true }, false],
    ["photo_check", { bodyArea: "ears", notificationEnabled: false }, true],
    ["medication", { medicationName: "Apoquel" }, false],
    ["medical_care", { medicalCareItems: [] }, false],
  ])("%s %j → %s", (type, fields, expected) => {
    expect(isRoutineEmpty({ ...base, type, ...fields })).toBe(expected);
  });
});

describe.each(Object.entries(FIELD_BY_TYPE))("readers tolerate malformed %s lists", (type, field) => {
  test.each(BAD_VALUES.map((v) => [JSON.stringify(v), v]))("%s", (_label, bad) => {
    const routine = { ...base, type, [field]: bad, times: { t: 1 }, days: "monday" };
    expect(() => getScheduleSummary(routine)).not.toThrow();
    expect(() => getNextReminderPreview(routine)).not.toThrow();
    expect(() => generateRemindersFromRoutine(routine)).not.toThrow();
    expect(() => generateOverdueInstances(routine)).not.toThrow();
    // The legacy wellness object is a real (single) check now and reminds; every other bad value yields none.
    if (type === ROUTINE_TYPES.WELLNESS_CHECK && bad === OBJECT_SCHEDULE) return;
    expect(generateRemindersFromRoutine(routine)).toEqual([]);
  });
});

test("the production wellness shape reminds as its one General check, with a plain summary (no raw values)", () => {
  const routine = { ...base, type: ROUTINE_TYPES.WELLNESS_CHECK, wellnessCheckItems: OBJECT_SCHEDULE };
  const summary = String(getScheduleSummary(routine));
  expect(summary).not.toMatch(/\[object/i);
  expect(summary).not.toMatch(/no active wellness/i);
  expect(generateRemindersFromRoutine(routine).length).toBeGreaterThan(0);
});
