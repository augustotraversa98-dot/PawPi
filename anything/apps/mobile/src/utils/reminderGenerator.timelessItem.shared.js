// A meal or walk stored without a time made `meal.time.split` / `walk.time.split` throw, and the store skipped the
// WHOLE routine: every other meal / walk of that routine stopped ringing. Now only the timeless item is skipped.
// Run under Europe/Rome (main suite) and America/Argentina/Buenos_Aires (tz-negative).
import { generateRemindersFromRoutine } from "./reminderGenerator";
import { ROUTINE_TYPES } from "../data/routinesData";

export function defineTimelessItemTests() {
  const base = { id: "9", petId: "1", isActive: true, notificationEnabled: true, createdAt: "2026-01-01T12:00:00.000Z" };
  const localTimes = (list) =>
    [...new Set(list.map((r) => {
      const d = new Date(r.scheduledAt);
      return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    }))].sort();

  test.each([undefined, null, ""])("a meal with time %p is skipped; the routine's other meal still rings", (time) => {
    const routine = {
      ...base,
      type: ROUTINE_TYPES.FEEDING,
      meals: [
        { id: "m1", name: "Breakfast", time, frequency: "daily" },
        { id: "m2", name: "Dinner", time: "19:30", frequency: "daily" },
      ],
    };
    const reminders = generateRemindersFromRoutine(routine, 3);
    expect(reminders.length).toBeGreaterThan(0);
    expect(localTimes(reminders)).toEqual(["19:30"]);
    expect(reminders.every((r) => r.mealId === "m2")).toBe(true);
  });

  test.each([undefined, null, ""])("a walk with time %p is skipped; the routine's other walk still rings", (time) => {
    const routine = {
      ...base,
      type: ROUTINE_TYPES.WALK,
      walks: [
        { name: "Morning walk", time, frequency: "daily" },
        { name: "Evening walk", time: "18:00", frequency: "daily" },
      ],
    };
    const reminders = generateRemindersFromRoutine(routine, 3);
    expect(reminders.length).toBeGreaterThan(0);
    expect(localTimes(reminders)).toEqual(["18:00"]);
  });
}
