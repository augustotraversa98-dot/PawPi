// QA night 2026-12-05 (Android, BlueStacks): editing ANY vet appointment failed with "Choose a valid date" (N-20),
// and "Upcoming appointments" listed visits from months ago (N-18).
import { appointmentToForm, upcomingAppointments } from "./VetAppointmentRoutineModal";

// The shape GET /api/vet-appointments returns: a `date` column serialised as a timestamp, a `time` column with seconds.
const fromApi = {
  id: 7,
  title: "Control anual",
  appointment_date: "2026-12-20T00:00:00.000Z",
  appointment_time: "11:00:00",
  clinic: null,
  reminder_enabled: true,
  add_to_calendar: true,
};

describe("appointmentToForm (edit an existing appointment)", () => {
  it("seeds the canonical YYYY-MM-DD date and HH:MM time the form validates", () => {
    const form = appointmentToForm(fromApi);
    expect(form.appointmentDate).toBe("2026-12-20");
    expect(form.appointmentDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(form.appointmentTime).toBe("11:00");
    expect(form.title).toBe("Control anual");
    expect(form.addToCalendar).toBe(true);
  });

  it("keeps a date-only value and falls back to 10:00 for a missing time", () => {
    const form = appointmentToForm({ appointment_date: "2027-01-05", appointment_time: null });
    expect(form.appointmentDate).toBe("2027-01-05");
    expect(form.appointmentTime).toBe("10:00");
  });

  it("leaves an unreadable date empty (the required-date message), never a raw string", () => {
    expect(appointmentToForm({ appointment_date: "soon" }).appointmentDate).toBe("");
  });
});

describe("upcomingAppointments", () => {
  const now = new Date(2026, 11, 5, 0, 30); // 5 Dec 2026, 00:30 local
  const list = [
    { id: 1, appointment_date: "2026-07-31T00:00:00.000Z" },
    { id: 2, appointment_date: "2026-12-05T00:00:00.000Z" },
    { id: 3, appointment_date: "2026-12-20" },
    { id: 4, appointment_date: null },
  ];

  it("keeps today and later, drops past visits and unreadable dates", () => {
    expect(upcomingAppointments(list, now).map((a) => a.id)).toEqual([2, 3]);
  });

  it("is empty when every appointment is in the past (the empty state shows)", () => {
    expect(upcomingAppointments([list[0]], now)).toEqual([]);
    expect(upcomingAppointments(undefined, now)).toEqual([]);
  });
});
