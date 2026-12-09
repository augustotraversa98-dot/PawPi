// Malformed stored routine data (QA 2026-12-04: production wellness routine 37 keeps its items as an
// OBJECT { day, time, frequency }) must never crash a reader. Every reader of a routine's list fields —
// card summary, next-reminder preview, reminder generator, overdue list — reads it as "no items".
import { asItemList, asTimeList, asDayList, normalizeRoutineShape } from "./routineShape";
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
    const r = { ...base, type: "wellness_check", wellnessCheckItems: OBJECT_SCHEDULE };
    const out = normalizeRoutineShape(r);
    expect(out.wellnessCheckItems).toEqual([]);
    expect("meals" in out).toBe(false);
    expect(r.wellnessCheckItems).toBe(OBJECT_SCHEDULE);
  });
});

describe.each(Object.entries(FIELD_BY_TYPE))("readers tolerate malformed %s lists", (type, field) => {
  test.each(BAD_VALUES.map((v) => [JSON.stringify(v), v]))("%s", (_label, bad) => {
    const routine = { ...base, type, [field]: bad, times: { t: 1 }, days: "monday" };
    expect(() => getScheduleSummary(routine)).not.toThrow();
    expect(() => getNextReminderPreview(routine)).not.toThrow();
    expect(() => generateRemindersFromRoutine(routine)).not.toThrow();
    expect(() => generateOverdueInstances(routine)).not.toThrow();
    expect(generateRemindersFromRoutine(routine)).toEqual([]);
  });
});

test("the production wellness shape yields no reminders and a plain summary (no raw values)", () => {
  const routine = { ...base, type: ROUTINE_TYPES.WELLNESS_CHECK, wellnessCheckItems: OBJECT_SCHEDULE };
  const summary = String(getScheduleSummary(routine));
  expect(summary).not.toMatch(/monday|\[object/i);
});

// TestFlight 1.0.7 (12-09): a photo check saved with the English label "Paws" showed "Chequeo de PAWS" / "Sacá una foto
// de Paws" instead of "Foto de las patas".
describe("photo check body area ids", () => {
  const { normalizeBodyArea } = require("./routineShape");

  test("labels become ids, ids and unknown values stay", () => {
    expect(normalizeBodyArea("Paws")).toBe("paws");
    expect(normalizeBodyArea(" Skin fur ")).toBe("skin_fur");
    expect(normalizeBodyArea("full_body")).toBe("full_body");
    expect(normalizeBodyArea("whiskers")).toBe("whiskers");
    expect(normalizeBodyArea(null)).toBe(null);
  });

  test("a routine's photo schedule is read with ids", () => {
    const out = normalizeRoutineShape({ id: 1, photoCheckSchedule: [{ bodyArea: "Paws", preferredTime: "10:00" }] });
    expect(out.photoCheckSchedule[0]).toEqual({ bodyArea: "paws", preferredTime: "10:00" });
    const clean = { id: 2, photoCheckSchedule: [{ bodyArea: "ears" }] };
    expect(normalizeRoutineShape(clean)).toBe(clean);
  });
});
