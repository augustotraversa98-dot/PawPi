// TestFlight build 39: a Medical Care card (Rabies, due tomorrow) said "NEXT: Not scheduled" while Health → Today
// listed tomorrow's reminder. The card's preview read routine.times, which Medical Care routines don't have (their
// schedule lives per item). It now previews the first reminder the reminder generator — the one Today uses — makes.
import { getNextReminderPreview, getScheduleSummary, ROUTINE_TYPES } from "./routinesData";
import { generateRemindersFromRoutine } from "@/utils/reminderGenerator";
import { defaultItemFor } from "@/components/Health/Reminders/MedicalCareRoutineModal";

const NOW = new Date(2026, 5, 10, 8, 0, 0); // Wed 2026-06-10 08:00 local

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
});
afterEach(() => jest.useRealTimers());

// What the manual vaccine form saves for an item added now ("remind me 1 week before" is its default).
const vaccine = (extra) => ({
  ...defaultItemFor("vaccine"),
  id: `mc_${NOW.getTime()}_abc123`,
  name: "Rabies",
  ...extra,
});
const routine = (items, extra) => ({
  id: "100",
  petId: "42",
  type: ROUTINE_TYPES.MEDICAL_CARE,
  isActive: true,
  notificationEnabled: true,
  createdAt: NOW.toISOString(),
  medicalCareItems: items,
  ...extra,
});
const NINE = /\b0?9:00\b/;

describe("getNextReminderPreview — Medical Care", () => {
  test("vaccine due tomorrow: the 09:00 reminder on the due day (the 1-week lead had already passed)", () => {
    const text = getNextReminderPreview(routine([vaccine({ nextDue: "2026-06-11" })]));
    expect(text).not.toBe("Not scheduled");
    expect(text).toMatch(/^Rabies vaccine due tomorrow at /);
    expect(text).toMatch(NINE);
  });

  test("vaccine due in 3 weeks: the reminder one week before, at 09:00", () => {
    const text = getNextReminderPreview(routine([vaccine({ nextDue: "2026-07-01" })]));
    expect(text).toMatch(/^Rabies vaccine due /);
    // The date part follows the app language (this bare test falls back to es-AR).
    expect(text).toMatch(/\b24\b/); // 2026-06-24
    expect(text).toMatch(/jun/i);
    expect(text).toMatch(NINE);
  });

  test("vaccine due in 6 months still previews (beyond Today's 14-day window)", () => {
    const text = getNextReminderPreview(routine([vaccine({ nextDue: "2026-12-10", reminderTiming: "on_due" })]));
    expect(text).toMatch(/\b10\b/); // 2026-12-10
    expect(text).toMatch(/dec|dic/i);
    expect(text).toMatch(NINE);
  });

  test("agrees with what the generator gives Today (earliest of several items)", () => {
    const r = routine([
      vaccine({ nextDue: "2026-06-20" }), // lead → 2026-06-13 09:00
      { ...defaultItemFor("flea_tick"), id: "mc_2_x", name: "Bravecto", nextDue: "2026-06-12", repeatInterval: "monthly" },
    ]);
    const first = generateRemindersFromRoutine(r, 14)
      .filter((x) => new Date(x.scheduledAt) >= NOW)
      .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt))[0];
    expect(new Date(first.scheduledAt).getDate()).toBe(12);
    const text = getNextReminderPreview(r);
    expect(text).toMatch(/^Bravecto due /);
    expect(text).toMatch(/\b12\b/);
    expect(text).toMatch(/jun/i);
  });

  test("reminders off for the routine: no reminder in Today, so 'Not scheduled'", () => {
    expect(
      getNextReminderPreview(routine([vaccine({ nextDue: "2026-06-11" })], { notificationEnabled: false })),
    ).toBe("Not scheduled");
  });

  test("paused routine: no preview at all (unchanged)", () => {
    expect(getNextReminderPreview(routine([vaccine({ nextDue: "2026-06-11" })], { isActive: false }))).toBeNull();
  });
});

// Tats, 2026-12-12: "Vacuna antirrábica" showed as "Vacuna Vacuna antirrábica pendiente", and the schedule said the dose
// is due 2027-06-11 while "Next" said 4 jun (the reminder, a week ahead) with nothing saying why.
describe("a vaccine named 'Vacuna …' and its lead time", () => {
  test("a name that already says vaccine is not said twice", () => {
    const text = getNextReminderPreview(routine([vaccine({ name: "Vacuna antirrábica", nextDue: "2026-06-11" })]));
    expect(text).toMatch(/^Vacuna antirrábica due tomorrow/);
    expect(text).not.toMatch(/vaccine due/);
  });

  test("the schedule line says the due day readably and when the reminder rings", () => {
    const summary = getScheduleSummary(routine([vaccine({ name: "Vacuna antirrábica", nextDue: "2027-06-11", reminderTiming: "1w" })]));
    expect(summary).toContain("Vacuna antirrábica (next due ");
    expect(summary).not.toContain("2027-06-11");
    expect(summary).toMatch(/reminder 1 week before\)$/);
  });

  test("a reminder on the due day says only the due day", () => {
    const summary = getScheduleSummary(routine([vaccine({ nextDue: "2027-06-11", reminderTiming: "on_due" })]));
    expect(summary).not.toMatch(/reminder/);
  });
});
