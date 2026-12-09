import { appointmentToReminder } from "./useVetAppointmentReminders";

jest.mock("./usePetProfile", () => ({ useCurrentPet: () => ({ data: null }) }));

// Regression (flow audit F1-02): Postgres returns `appointment_time` as "HH:MM:SS" and the date as
// a date/ISO string. The old `${date}T${time}:00` string was an Invalid Date, which threw in
// toISOString() and hid EVERY vet appointment from Today.
describe("appointmentToReminder", () => {
  const base = { id: 7, pet_id: 1, owner_user_id: 2, title: "Vaccines", status: "scheduled" };

  test.each([
    ["2026-10-20", "09:30"],
    ["2026-10-20", "09:30:00"],
    ["2026-10-20T00:00:00.000Z", "09:30:00"],
  ])("reads date %s + time %s as LOCAL 09:30 on 20 Oct", (appointment_date, appointment_time) => {
    const r = appointmentToReminder({ ...base, appointment_date, appointment_time });
    const at = new Date(r.appointmentDateTime);
    expect(at.getFullYear()).toBe(2026);
    expect(at.getMonth()).toBe(9);
    expect(at.getDate()).toBe(20);
    expect(at.getHours()).toBe(9);
    expect(at.getMinutes()).toBe(30);
    expect(r.id).toBe("vet_apt_7");
  });

  test("honours reminder_timing offsets", () => {
    const r = appointmentToReminder({
      ...base,
      appointment_date: "2026-10-20",
      appointment_time: "09:30:00",
      reminder_timing: "1_day_before",
    });
    expect(new Date(r.appointmentDateTime).getTime() - new Date(r.nextTriggerAt).getTime()).toBe(24 * 3600 * 1000);
  });

  // R4-3-09 (RISKY: reminder timing). The main suite runs in Europe/Rome: clocks go forward at 02:00 on
  // Sun 29 Mar 2026 and back at 03:00 on Sun 25 Oct. A lead that spans that moment kept 24 h, so it rang at
  // 08:30 / 10:30 instead of 09:30. "N days before" keeps the clock time.
  test.each([
    ["2026-03-29", "1_day_before", [2026, 2, 28]],
    ["2026-03-30", "2_days_before", [2026, 2, 28]],
    ["2026-04-03", "1_week_before", [2026, 2, 27]],
    ["2026-10-25", "1_day_before", [2026, 9, 24]],
    ["2026-03-01", "1_day_before", [2026, 1, 28]],
    ["2028-03-01", "1_day_before", [2028, 1, 29]],
  ])("%s %s rings at 09:30 local on the earlier day across DST / month ends", (appointment_date, reminder_timing, [y, m, d]) => {
    const r = appointmentToReminder({ ...base, appointment_date, appointment_time: "09:30:00", reminder_timing });
    const at = new Date(r.nextTriggerAt);
    expect([at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes()]).toEqual([y, m, d, 9, 30]);
  });

  test("1_hour_before stays a true hour", () => {
    const r = appointmentToReminder({ ...base, appointment_date: "2026-03-29", appointment_time: "03:30", reminder_timing: "1_hour_before" });
    expect(new Date(r.appointmentDateTime) - new Date(r.nextTriggerAt)).toBe(3600 * 1000);
  });

  test("a row with an unreadable date is skipped (null), never throws", () => {
    expect(appointmentToReminder({ ...base, appointment_date: "garbage", appointment_time: "x" })).toBeNull();
    expect(appointmentToReminder({ ...base, appointment_date: undefined, appointment_time: undefined })).toBeNull();
  });
});
