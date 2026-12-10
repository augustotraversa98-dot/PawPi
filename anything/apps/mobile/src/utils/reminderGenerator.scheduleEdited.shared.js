// Overdue ("Vencidos") after a schedule edit. Past instances are re-derived from the CURRENT schedule, so a schedule
// changed later invented missed occurrences on every past day of the 30-day window:
//   • a weekly wellness check switched to daily → a missed check on each of the last 30 days;
//   • a second dose time (20:00) added to a daily med → a missed 20:00 dose on every past day.
// The forms now stamp `scheduleSavedAt` when the schedule changes, and Overdue lists nothing from before that day.
// Also: a course's startDate is a LOCAL calendar day (in Argentina the UTC parse began it at 21:00 the evening
// before), and a missed dose on the course's LAST day is listed (the forward generator rings it).
// Run under Europe/Rome (main suite) and America/Argentina/Buenos_Aires (tz-negative).
import { buildResolutionIndex, buildOverdueReminders } from "./reminderResolution";
import { stampSchedule, defaultItemFor } from "@/components/Health/Reminders/MedicalCareRoutineModal";
import { stampWellnessSchedule } from "@/components/Health/Reminders/WellnessCheckRoutineModal";
import { generateOverdueInstances } from "./reminderGenerator";
import { ROUTINE_TYPES } from "../data/routinesData";

export function defineScheduleEditedTests() {
  const local = (m, d, h, min = 0) => new Date(2026, m, d, h, min, 0);
  const NOW = local(11, 10, 12); // Thu 10 Dec 2026, 12:00 local
  const SAVED_TODAY = local(11, 10, 11, 30).toISOString();

  const overdue = (routine, idx = {}) =>
    buildOverdueReminders({ routines: [routine], index: buildResolutionIndex(idx), now: NOW });
  const days = (list) =>
    list.map((r) => {
      const d = new Date(r.scheduledAt);
      return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    });

  const wellness = (item) => ({
    id: "5",
    petId: "1",
    isActive: true,
    notificationEnabled: true,
    type: ROUTINE_TYPES.WELLNESS_CHECK,
    createdAt: local(9, 1, 9).toISOString(),
    wellnessCheckItems: [{ id: "w1", checkType: "general", preferredTime: "10:00", days: [], ...item }],
  });
  const med = (item) => ({
    id: "7",
    petId: "1",
    isActive: true,
    notificationEnabled: true,
    type: ROUTINE_TYPES.MEDICAL_CARE,
    createdAt: local(9, 1, 9).toISOString(),
    medicalCareItems: [
      { id: "m1", type: "medication", name: "Apoquel", frequency: "daily", times: ["08:00"], startDate: "2026-10-01", ...item },
    ],
  });
  const dose = (m, d, h) => ({
    routine_id: 7,
    medical_care_item_id: "m1",
    given_at: local(m, d, h).toISOString(),
    status: "given",
  });
  // Every 08:00 dose of the last 30 days was given.
  const allMorningDoses = () => {
    const out = [];
    for (let d = new Date(2026, 10, 10); d <= NOW; d.setDate(d.getDate() + 1)) {
      out.push(dose(d.getMonth(), d.getDate(), 8));
    }
    return out;
  };

  test("a weekly check switched to daily today lists only today's check, not 30 past days", () => {
    const before = wellness({ frequency: "weekly", preferredDay: 6 });
    const edited = stampWellnessSchedule(
      { ...before.wellnessCheckItems[0], frequency: "daily" },
      before.wellnessCheckItems[0],
      new Date(SAVED_TODAY),
    );
    expect(edited.scheduleSavedAt).toBe(SAVED_TODAY);
    expect(days(overdue(wellness(edited)))).toEqual(["12/10 10:00"]);
  });

  // The window the past checks are derived from. Overdue itself lists only the newest missed check (a check is
  // owed once: reminderResolution.checkGroupKey), so the window is asserted on the generator.
  const past = (routine) => generateOverdueInstances(routine, { lookbackDays: 30, now: NOW });

  test("an item with no stamp (never edited since) keeps its full Overdue window (today + 30 days)", () => {
    expect(past(wellness({ frequency: "daily" })).length).toBe(31);
    expect(days(overdue(wellness({ frequency: "daily" })))).toEqual(["12/10 10:00"]);
  });

  test("a stamp from an earlier day: missed checks since that day still show", () => {
    const item = { frequency: "daily", scheduleSavedAt: local(11, 8, 18).toISOString() };
    expect(days(past(wellness(item)).sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt)))).toEqual(["12/10 10:00", "12/9 10:00", "12/8 10:00"]);
  });

  test("adding a 20:00 dose to a daily med lists no missed 20:00 dose on past days", () => {
    const before = med({}).medicalCareItems[0];
    const edited = { ...stampSchedule({ ...before, times: ["08:00", "20:00"] }, before) };
    expect(edited.scheduleSavedAt).toBeDefined();
    const pinned = { ...edited, scheduleSavedAt: SAVED_TODAY };
    expect(overdue(med(pinned), { medicalLogs: allMorningDoses() })).toEqual([]);
  });

  test("a dose moved earlier today still shows once its new time has passed", () => {
    const item = { times: ["09:00"], scheduleSavedAt: SAVED_TODAY };
    expect(days(overdue(med(item), { medicalLogs: allMorningDoses() }))).toEqual(["12/10 09:00"]);
  });

  test("editing a med's name, dose or note keeps its stamp (no new floor)", () => {
    const before = { ...defaultItemFor("medication"), name: "Apoquel", scheduleSavedAt: "2026-11-01T12:00:00.000Z" };
    for (const patch of [{ name: "Apoquel 16" }, { dose: "1/2" }, { notes: "with food" }]) {
      expect(stampSchedule({ ...before, ...patch }, before).scheduleSavedAt).toBe(before.scheduleSavedAt);
    }
    for (const patch of [{ times: ["09:00", "21:00"] }, { frequency: "weekly" }, { days: [1] }, { endDate: "2026-12-31" }, { reminderEnabled: false }]) {
      expect(stampSchedule({ ...before, ...patch }, before).scheduleSavedAt).not.toBe(before.scheduleSavedAt);
    }
  });

  test("editing a check's notes keeps its stamp; a new check is stamped", () => {
    const loaded = { id: "w1", checkType: "general", frequency: "weekly", preferredDay: 6, preferredTime: "10:00", days: [], reminderEnabled: true, scheduleSavedAt: null };
    expect(stampWellnessSchedule({ ...loaded, notes: "ears too" }, loaded)).toEqual({ ...loaded, notes: "ears too" });
    expect(stampWellnessSchedule({ ...loaded, preferredTime: "18:00" }, loaded, NOW).scheduleSavedAt).toBe(NOW.toISOString());
    expect(stampWellnessSchedule(loaded, undefined, NOW).scheduleSavedAt).toBe(NOW.toISOString());
  });

  test("a course starting on 8 Dec lists no missed 22:00 dose on 7 Dec", () => {
    const routine = { ...med({ times: ["22:00"], startDate: "2026-12-08" }), createdAt: local(11, 3, 9).toISOString() };
    expect(days(overdue(routine))).toEqual(["12/9 22:00", "12/8 22:00"]);
  });

  test("a missed dose on the course's last day is listed", () => {
    const routine = med({ times: ["20:00"], startDate: "2026-12-01", endDate: "2026-12-09" });
    const logs = [1, 2, 3, 4, 5, 6, 7, 8].map((d) => dose(11, d, 20));
    expect(days(overdue(routine, { medicalLogs: logs }))).toEqual(["12/9 20:00"]);
  });
}
