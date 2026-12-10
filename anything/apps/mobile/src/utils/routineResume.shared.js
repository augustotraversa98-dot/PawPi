// Resuming a paused routine must not list the paused days as missed in "Vencidos". Past occurrences are re-derived
// from the schedule, so a wellness check / medicine paused for two weeks came back with a missed item for every day
// of the pause (up to the 30-day Overdue window). Resume stamps scheduleSavedAt, the floor Overdue already respects.
// Run under Europe/Rome (main suite) and America/Argentina/Buenos_Aires (tz-negative).
import { buildResolutionIndex, buildOverdueReminders } from "./reminderResolution";
import { resumeScheduleStamps } from "./routineResume";
import { generateOverdueInstances } from "./reminderGenerator";
import { ROUTINE_TYPES } from "../data/routinesData";

export function defineResumeTests() {
  const local = (m, d, h, min = 0) => new Date(2026, m, d, h, min, 0);
  const NOW = local(11, 10, 12); // Thu 10 Dec 2026, 12:00 local
  const RESUMED = local(11, 10, 11, 30); // resumed today at 11:30

  const overdue = (routine) =>
    buildOverdueReminders({ routines: [routine], index: buildResolutionIndex({}), now: NOW });
  const days = (list) =>
    list.map((r) => {
      const d = new Date(r.scheduledAt);
      return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    });
  // What the store holds after the resume PUT round-trips (the server keeps the items JSON as sent).
  const resumed = (routine) => {
    const u = resumeScheduleStamps(routine, RESUMED);
    return {
      ...routine,
      isActive: true,
      ...(u.wellnessCheckSchedule ? { wellnessCheckItems: u.wellnessCheckSchedule } : {}),
      ...(u.medicalCareItems ? { medicalCareItems: u.medicalCareItems } : {}),
      ...(u.photoCheckSchedule ? { photoCheckSchedule: u.photoCheckSchedule } : {}),
    };
  };
  const base = { id: "5", petId: "1", isActive: false, notificationEnabled: true, createdAt: local(9, 1, 9).toISOString() };

  const wellness = { ...base, type: ROUTINE_TYPES.WELLNESS_CHECK, wellnessCheckItems: [{ id: "w1", checkType: "general", frequency: "daily", preferredTime: "10:00", days: [] }] };
  const med = {
    ...base,
    type: ROUTINE_TYPES.MEDICAL_CARE,
    medicalCareItems: [
      { id: "m1", type: "medication", name: "Apoquel", frequency: "daily", times: ["08:00"], startDate: "2026-10-01" },
      { id: "v1", type: "vaccine", name: "Rabies", nextDue: "2027-03-01", reminderTiming: "1w" },
    ],
  };
  const photo = { ...base, type: ROUTINE_TYPES.PHOTO_CHECK, photoCheckSchedule: [{ bodyArea: "eyes", frequency: "daily", preferredTime: "09:00", reminderEnabled: true }] };

  test("a daily wellness check resumed today lists only today's check, not the paused month", () => {
    // The bug: every past day was derived. (Overdue itself now lists only the newest missed check, so the window
    // is asserted on the generator.)
    const past = (r) => generateOverdueInstances(r, { lookbackDays: 30, now: NOW });
    expect(past({ ...wellness, isActive: true }).length).toBe(31);
    expect(days(past(resumed(wellness)))).toEqual(["12/10 10:00"]);
    expect(days(overdue(resumed(wellness)))).toEqual(["12/10 10:00"]);
  });

  test("a daily medicine resumed today lists only today's missed dose", () => {
    expect(days(overdue(resumed(med)))).toEqual(["12/10 08:00"]);
  });

  test("a daily photo check resumed today lists only today's", () => {
    expect(days(overdue(resumed(photo)))).toEqual(["12/10 09:00"]);
  });

  test("the stamp goes on the resumed items only; a vaccine keeps its own (it also decides when it rings)", () => {
    const u = resumeScheduleStamps(med, RESUMED);
    expect(u.medicalCareItems[0].scheduleSavedAt).toBe(RESUMED.toISOString());
    expect(u.medicalCareItems[1]).toBe(med.medicalCareItems[1]);
    expect(resumeScheduleStamps(wellness, RESUMED).wellnessCheckSchedule[0]).toEqual({
      ...wellness.wellnessCheckItems[0],
      scheduleSavedAt: RESUMED.toISOString(),
    });
  });

  test("nothing to stamp: feeding / walks / a legacy object-shaped wellness schedule", () => {
    expect(resumeScheduleStamps({ ...base, type: ROUTINE_TYPES.FEEDING, meals: [{ time: "08:00" }] }, RESUMED)).toEqual({});
    expect(resumeScheduleStamps({ ...wellness, wellnessCheckItems: { general: true } }, RESUMED)).toEqual({});
  });
}
