// A vaccine's "remind me before" moment can already be over when the item is saved: added, or re-dated, inside that
// window. Such an item used to stay silent. It now rings once, at 09:00 on the due day, as Quick add does in the same
// case. A lead that could still ring keeps ringing on its own day only.
// Run under BOTH jest configs: Europe/Rome (main suite) and America/Argentina/Buenos_Aires (tz-negative).
import { generateRemindersFromRoutine, generateOverdueInstances } from "./reminderGenerator";
import { defaultItemFor, stampSchedule } from "@/components/Health/Reminders/MedicalCareRoutineModal";
import { ROUTINE_TYPES } from "@/data/routinesData";

export function defineVaccineAfterLeadTests() {
  const NOW = new Date(2026, 5, 10, 8, 0, 0); // Wed 2026-06-10 08:00 local
  const at = (m, d, h = 12) => new Date(2026, m - 1, d, h);

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  const itemId = (addedAt) => `mc_${addedAt.getTime()}_abc123`;
  // The stored values the manual vaccine form saves, for an item added at `addedAt`.
  const vaccine = (addedAt, extra) => ({
    ...defaultItemFor("vaccine"),
    id: itemId(addedAt),
    name: "Rabies",
    startDate: "2026-01-05",
    ...extra,
  });
  const routine = (item, createdAt = NOW) => ({
    id: "100",
    petId: "42",
    type: ROUTINE_TYPES.MEDICAL_CARE,
    isActive: true,
    notificationEnabled: true,
    createdAt: createdAt.toISOString(),
    medicalCareItems: [item],
  });
  const upcoming = (r, days = 40) => generateRemindersFromRoutine(r, days);
  const missed = (r) => generateOverdueInstances(r, { lookbackDays: 30 });
  const local = (x) => {
    const d = new Date(x.scheduledAt);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()];
  };
  // The id is a durable dismissal key. A repeating item dates it from 09:00 on the due day; a "once" item keeps what
  // shipped builds derived from `new Date("YYYY-MM-DD")` (the day before, west of UTC).
  const dueDayId = (item) => {
    const [y, m, d] = item.nextDue.split("-").map(Number);
    const day = item.frequency === "once" ? new Date(item.nextDue) : new Date(y, m - 1, d);
    day.setHours(9, 0, 0, 0);
    return `reminder_100_${item.id}_${day.toISOString().split("T")[0]}`;
  };

  describe.each([
    ["the form's saved values", {}],
    ["frequency once", { frequency: "once" }],
  ])("a vaccine added after its advance date (%s)", (_label, cadence) => {
    it.each([
      ["1w", "2026-06-11", [2026, 6, 11, 9]],
      ["1w", "2026-06-13", [2026, 6, 13, 9]],
      ["2w", "2026-06-20", [2026, 6, 20, 9]],
      ["1m", "2026-07-01", [2026, 7, 1, 9]],
    ])("lead %s, due %s: rings once, on the due day", (reminderTiming, nextDue, expected) => {
      const item = vaccine(NOW, { ...cadence, reminderTiming, nextDue });
      const reminders = upcoming(routine(item));

      expect(reminders.map(local)).toEqual([expected]);
      expect(reminders[0].id).toBe(dueDayId(item));
    });

    it("added to a routine that is months old: still rings on the due day", () => {
      const item = vaccine(NOW, { ...cadence, nextDue: "2026-06-13" });

      expect(upcoming(routine(item, at(1, 5))).map(local)).toEqual([[2026, 6, 13, 9]]);
    });

    it("an item id without a timestamp falls back to when the routine was created", () => {
      const item = { ...vaccine(NOW, { ...cadence, nextDue: "2026-06-13" }), id: "vac1" };

      expect(upcoming(routine(item)).map(local)).toEqual([[2026, 6, 13, 9]]);
    });

    it("shows as one missed item once the due day has passed", () => {
      const item = vaccine(at(6, 6), { ...cadence, nextDue: "2026-06-08", startDate: "2026-06-06" });
      const r = routine(item, at(6, 6));

      expect(missed(r).map(local)).toEqual([[2026, 6, 8, 9]]);
      expect(missed(r)[0].id).toBe(dueDayId(item));
      expect(upcoming(r)).toEqual([]);
    });

    it("a lead that is still to come rings on the lead day only", () => {
      const item = vaccine(NOW, { ...cadence, nextDue: "2026-06-24" });

      expect(upcoming(routine(item)).map(local)).toEqual([[2026, 6, 17, 9]]);
    });

    it("a lead that already rang is not followed by a second ring on the due day", () => {
      const item = vaccine(at(1, 5), { ...cadence, nextDue: "2026-06-13" });
      const r = routine(item, at(1, 5));

      expect(upcoming(r)).toEqual([]);
      expect(missed(r).map(local)).toEqual([[2026, 6, 6, 9]]);
    });

    it("added on the lead day before 09:00 rings that morning; after 09:00 it rings on the due day", () => {
      const early = vaccine(NOW, { ...cadence, nextDue: "2026-06-17" });
      expect(upcoming(routine(early)).map(local)).toEqual([[2026, 6, 10, 9]]);

      jest.setSystemTime(at(6, 10, 10));
      const late = vaccine(at(6, 10, 10), { ...cadence, nextDue: "2026-06-17" });
      expect(upcoming(routine(late, at(6, 10, 10))).map(local)).toEqual([[2026, 6, 17, 9]]);
    });

    it("an old item re-dated inside the lead window rings on the new due day", () => {
      const item = vaccine(at(1, 5), { ...cadence, nextDue: "2026-06-13", scheduleSavedAt: NOW.toISOString() });

      expect(upcoming(routine(item, at(1, 5))).map(local)).toEqual([[2026, 6, 13, 9]]);
    });
  });

  it("a yearly vaccine rings on the first due day, then a week ahead the next year", () => {
    const item = vaccine(NOW, { frequency: "yearly", repeatInterval: "yearly", nextDue: "2026-06-13" });

    expect(upcoming(routine(item), 400).map(local)).toEqual([
      [2026, 6, 13, 9],
      [2027, 6, 6, 9],
    ]);
  });

  describe("the vaccine form records when the schedule was saved", () => {
    const saved = vaccine(at(1, 5), { nextDue: "2027-04-10" });

    it("stamps a new item", () => {
      expect(stampSchedule(saved, undefined).scheduleSavedAt).toBe(NOW.toISOString());
    });

    it.each([
      ["nextDue", "2026-06-13"],
      ["reminderTiming", "2w"],
      ["reminderEnabled", false],
    ])("stamps an item whose %s changed", (field, value) => {
      expect(stampSchedule({ ...saved, [field]: value }, saved).scheduleSavedAt).toBe(NOW.toISOString());
    });

    it("leaves the stamp alone when only other details changed, saved before or not", () => {
      expect(stampSchedule({ ...saved, notes: "left leg" }, saved).scheduleSavedAt).toBeUndefined();

      const stamped = { ...saved, scheduleSavedAt: at(2, 1).toISOString() };
      expect(stampSchedule({ ...stamped, notes: "left leg" }, stamped).scheduleSavedAt).toBe(stamped.scheduleSavedAt);
    });
  });
}
