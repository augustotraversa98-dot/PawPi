// TestFlight build 43 (Mango, Ibuprofeno): a daily dose given yesterday at 20:00, then its time edited to 01:12.
// Today showed TWO overdue cards, "01:12" and "Ayer 01:12". Yesterday's was a phantom: the dose of that day was given
// (at the old time), but the instance re-derived at the NEW time found no log at exactly 01:12 yesterday.
// A dose log whose time matches no instance of that PAST day now covers one open instance of that day.

import {
  buildResolutionIndex,
  buildOverdueReminders,
  resolveMedicalBySpareLogs,
} from "./reminderResolution";
import { ROUTINE_TYPES } from "../data/routinesData";

const local = (y, m, d, h, min = 0) => new Date(y, m, d, h, min, 0);
const iso = (...a) => local(...a).toISOString();

const routine = (times, over = {}) => ({
  id: "47",
  petId: "6",
  isActive: true,
  notificationEnabled: true,
  type: ROUTINE_TYPES.MEDICAL_CARE,
  createdAt: iso(2026, 11, 7, 19, 50),
  medicalCareItems: [
    { id: "mc_ibu", type: "medication", name: "Ibuprofeno", times, frequency: "daily", startDate: "2026-12-07" },
  ],
  ...over,
});

const dose = (at, status = "given") => ({
  routine_id: 47,
  medical_care_item_id: "mc_ibu",
  given_at: at,
  status,
});

// 10 Dec, 01:15 local: the moment of the screenshot. Doses on 8 and 9 Dec were given at 20:00 (the old time).
const NOW = local(2026, 11, 10, 1, 15);
const HISTORY = [dose(iso(2026, 11, 8, 20)), dose(iso(2026, 11, 9, 20))];

const overdueFor = (r, logs, now = NOW) =>
  buildOverdueReminders({
    routines: [r],
    index: buildResolutionIndex({ medicalLogs: logs }),
    now,
    petId: "6",
  });

const day = (r) => new Date(r.scheduledAt).getDate();

it("after the time is edited to 01:12, past days given at the old time are NOT overdue; today's real dose is", () => {
  const overdue = overdueFor(routine(["01:12"]), HISTORY);
  expect(overdue.map(day)).toEqual([10]);
});

it("a past day with NO dose logged is still overdue (a real miss is never hidden)", () => {
  const overdue = overdueFor(routine(["01:12"]), [dose(iso(2026, 11, 8, 20))]);
  expect(overdue.map(day)).toEqual([10, 9]);
});

it("one log covers ONE instance: twice a day with one dose that day leaves the other dose overdue", () => {
  const twice = routine(["08:00", "18:00"]);
  const now = local(2026, 11, 10, 7, 0);
  // 9 Dec: a single dose logged by hand at 12:30 (no instance has that time).
  const overdue = overdueFor(twice, [dose(iso(2026, 11, 9, 12, 30))], now);
  const ninth = overdue.filter((r) => day(r) === 9).map((r) => new Date(r.scheduledAt).getHours());
  expect(ninth).toEqual([18]); // 08:00 covered (earliest first), 18:00 still owed
});

it("a log that exactly matches one instance is not reused for another the same day", () => {
  const twice = routine(["08:00", "18:00"]);
  const now = local(2026, 11, 10, 7, 0);
  const overdue = overdueFor(twice, [dose(iso(2026, 11, 9, 8))], now);
  expect(overdue.filter((r) => day(r) === 9).map((r) => new Date(r.scheduledAt).getHours())).toEqual([18]);
});

it("a follow-up note is not a dose: it never covers an instance", () => {
  const overdue = overdueFor(routine(["01:12"]), [
    dose(iso(2026, 11, 8, 20)),
    dose(iso(2026, 11, 9, 20), "follow_up"),
  ]);
  expect(overdue.map(day)).toEqual([10, 9]);
});

it("today stays exact: a dose given earlier today and then moved later still shows when the new time passes", () => {
  const r = routine(["01:12"]);
  const overdue = overdueFor(r, [...HISTORY, dose(iso(2026, 11, 10, 0, 30))]);
  expect(overdue.map(day)).toEqual([10]);
});

it("resolveMedicalBySpareLogs is a no-op without logs", () => {
  expect(resolveMedicalBySpareLogs({ open: [{ id: "x" }], all: [], index: buildResolutionIndex({}) }).size).toBe(0);
});

it("a dose saved offline (pending row from the outbox) resolves today's instance like a server log", () => {
  const pending = { ...dose(iso(2026, 11, 10, 1, 12)), id: null, pending: true };
  expect(overdueFor(routine(["01:12"]), [...HISTORY, pending])).toEqual([]);
});
