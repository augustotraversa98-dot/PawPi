// Shared body for the local-calendar-day regression (AUDIT_2026-09 A-12). Run under BOTH
// jest configs: Europe/Rome (main suite — must not change behaviour there) and
// America/Argentina/Buenos_Aires (tz-negative — where `new Date("YYYY-MM-DD")` shifted a day).
import { generateRemindersFromRoutine, generateOverdueInstances } from "./reminderGenerator";
import { ROUTINE_TYPES } from "../data/routinesData";

export function defineLocalDateTests() {
  const NOW = new Date(2026, 5, 10, 8, 0, 0); // Wed 2026-06-10 08:00 local

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  const base = (overrides) => ({
    id: "100",
    petId: "42",
    isActive: true,
    notificationEnabled: true,
    times: [],
    days: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  });
  const localDay = (iso) => {
    const d = new Date(iso);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()];
  };

  test("a medication course starting TOMORROW does not emit a dose today, and keeps its last day", () => {
    const reminders = generateRemindersFromRoutine(
      base({
        type: ROUTINE_TYPES.MEDICATION,
        times: ["08:00"],
        startDate: "2026-06-11",
        endDate: "2026-06-15",
      }),
      14,
    );

    expect(reminders.map((r) => localDay(r.scheduledAt))).toEqual([
      [2026, 6, 11, 8],
      [2026, 6, 12, 8],
      [2026, 6, 13, 8],
      [2026, 6, 14, 8],
      [2026, 6, 15, 8],
    ]);
  });

  test("a vet appointment fires on the appointment's local day, with a stable id", () => {
    const reminders = generateRemindersFromRoutine(
      base({
        type: ROUTINE_TYPES.VET_APPOINTMENT,
        date: "2026-06-12",
        times: ["10:30"],
        appointmentTitle: "Vaccines",
      }),
      14,
    );

    expect(reminders).toHaveLength(1);
    expect(localDay(reminders[0].scheduledAt)).toEqual([2026, 6, 12, 10]);
    expect(reminders[0].id).toBe("reminder_100_2026-06-12");
  });

  describe.each([
    ["no frequency", {}],
    ["frequency once", { frequency: "once" }],
  ])("a dated medical-care item with %s", (_label, cadence) => {
    const routine = (item) =>
      base({
        type: ROUTINE_TYPES.MEDICAL_CARE,
        medicalCareItems: [{ id: "vac1", type: "vaccine", name: "Rabies", ...cadence, ...item }],
      });
    // The id is a durable dismissal key. It stays exactly what shipped builds derive on this device: the date of
    // 09:00 on the day `new Date("YYYY-MM-DD")` lands on (the day BEFORE, west of UTC).
    const shippedId = (value, offsetDays = 0) => {
      const d = new Date(value);
      d.setDate(d.getDate() + offsetDays);
      d.setHours(9, 0, 0, 0);
      return `reminder_100_vac1_${d.toISOString().split("T")[0]}`;
    };

    test("fires on the due date itself, keeping the shipped id", () => {
      const reminders = generateRemindersFromRoutine(routine({ nextDue: "2026-06-20" }), 14);

      expect(reminders.map((r) => localDay(r.scheduledAt))).toEqual([[2026, 6, 20, 9]]);
      expect(reminders[0].id).toBe(shippedId("2026-06-20"));
    });

    test("counts the vaccine lead back from the due date", () => {
      const reminders = generateRemindersFromRoutine(
        routine({ nextDue: "2026-06-20", reminderTiming: "1w" }),
        14,
      );

      expect(reminders.map((r) => localDay(r.scheduledAt))).toEqual([[2026, 6, 13, 9]]);
      expect(reminders[0].id).toBe(shippedId("2026-06-20", -7));
    });

    test("due today is still upcoming at 08:00, not overdue", () => {
      const r = routine({ nextDue: "2026-06-10" });

      expect(generateRemindersFromRoutine(r, 14).map((x) => localDay(x.scheduledAt))).toEqual([[2026, 6, 10, 9]]);
      expect(generateOverdueInstances(r)).toEqual([]);
    });

    test("overdue is dated on the due date, with the shipped id", () => {
      const missed = generateOverdueInstances(routine({ nextDue: "2026-06-09" }));

      expect(missed.map((r) => localDay(r.scheduledAt))).toEqual([[2026, 6, 9, 9]]);
      expect(missed[0].id).toBe(shippedId("2026-06-09"));
    });
  });

  test("a medical-care dose item starting tomorrow is not dosed today and includes its end day", () => {
    const reminders = generateRemindersFromRoutine(
      base({
        type: ROUTINE_TYPES.MEDICAL_CARE,
        medicalCareItems: [
          {
            id: "med1",
            type: "medication",
            name: "Rimadyl",
            times: ["09:00"],
            startDate: "2026-06-11",
            endDate: "2026-06-12",
          },
        ],
      }),
      14,
    );

    expect(reminders.map((r) => localDay(r.scheduledAt))).toEqual([
      [2026, 6, 11, 9],
      [2026, 6, 12, 9],
    ]);
  });
}
