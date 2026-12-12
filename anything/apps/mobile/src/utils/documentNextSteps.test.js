// Next steps after a vet document is read: which suggestion each proposed record gets, and the reminder it creates.

jest.mock("@/components/Health/Reminders/MedicalCareRoutineModal", () => ({
  defaultItemFor: (type) => ({ id: "mc_test", type, times: ["09:00"], reminderTiming: "1w", nextDue: "" }),
}));

import { medicationTimes, nextStepFor, reminderRoutine, vaccineStep } from "./documentNextSteps";

const TODAY = "2026-12-11";
const MORNING = new Date(2026, 11, 11, 8, 0);

describe("vaccineStep", () => {
  it("offers a reminder for a vaccine that is still valid, and a vet for one that expired", () => {
    expect(vaccineStep({ name: "Rabies", expiresOn: "2027-03-03" }, TODAY)).toEqual({ kind: "remind", date: "2027-03-03" });
    expect(vaccineStep({ name: "Rabies", expiresOn: TODAY }, TODAY)).toEqual({ kind: "remind", date: TODAY });
    expect(vaccineStep({ name: "Rabies", expiresOn: "2026-10-01" }, TODAY)).toEqual({ kind: "expired", date: "2026-10-01" });
  });

  it("offers nothing without a clear date or a name", () => {
    expect(vaccineStep({ name: "Rabies", expiresOn: "" }, TODAY)).toBeNull();
    expect(vaccineStep({ name: "Rabies", expiresOn: "March 2027" }, TODAY)).toBeNull();
    expect(vaccineStep({ name: " ", expiresOn: "2027-03-03" }, TODAY)).toBeNull();
  });
});

describe("medicationTimes", () => {
  it.each([
    ["Once daily", ["09:00"]],
    ["1x/day", ["09:00"]],
    ["una vez por día", ["09:00"]],
    ["Twice a day", ["08:00", "20:00"]],
    ["BID", ["08:00", "20:00"]],
    ["cada 12 horas", ["08:00", "20:00"]],
    ["Cada 12 hs", ["08:00", "20:00"]],
    ["cada doce horas", ["08:00", "20:00"]],
    ["c/12h", ["08:00", "20:00"]],
    ["12/12", ["08:00", "20:00"]],
    ["q12h", ["08:00", "20:00"]],
    ["dos veces al día", ["08:00", "20:00"]],
    ["2 veces por día", ["08:00", "20:00"]],
    ["every 8 hours", ["06:00", "14:00", "22:00"]],
    ["cada 8 horas", ["06:00", "14:00", "22:00"]],
    ["cada 6 horas", ["00:00", "06:00", "12:00", "18:00"]],
    ["cada 24 horas", ["09:00"]],
    ["tres veces al día", ["08:00", "14:00", "20:00"]],
    ["four times a day", ["08:00", "12:00", "16:00", "20:00"]],
    ["Recordame la pastilla de Phoebe cada 12 horas por 7 días", ["08:00", "20:00"]],
  ])("%s", (text, times) => expect(medicationTimes(text)).toEqual(times));

  it.each(["", "as needed", "every other day", "weekly", "dos veces por semana", "twice a week", "día por medio", "cada 48 horas", "el 12/12 le dieron un antibiótico"])("no daily schedule for %p", (text) => {
    expect(medicationTimes(text)).toBeNull();
  });
});

it("nextStepFor only suggests for vaccines and medications", () => {
  expect(nextStepFor("medications", { name: "Apoquel", frequency: "twice daily" }, TODAY)).toEqual({
    kind: "remind",
    times: ["08:00", "20:00"],
  });
  expect(nextStepFor("labResults", { testName: "CBC" }, TODAY)).toBeNull();
});

describe("reminderRoutine", () => {
  it("a vaccine reminder rings a week before it is due, once", () => {
    const routine = reminderRoutine(
      "vaccinations",
      { name: "Rabies", dateGiven: "2026-03-03", expiresOn: "2027-03-03", clinicName: "VetCo" },
      { petId: 3, today: TODAY, now: MORNING },
    );
    expect(routine).toMatchObject({ type: "medical_care", petId: 3, notificationEnabled: true });
    expect(routine.medicalCareItems[0]).toMatchObject({
      type: "vaccine",
      name: "Rabies",
      frequency: "one_time",
      nextDue: "2027-03-03",
      lastGiven: "2026-03-03",
      vetClinic: "VetCo",
      reminderTiming: "1w",
    });
  });

  it("a vaccine due within the week rings on the day", () => {
    const routine = reminderRoutine("vaccinations", { name: "Rabies", expiresOn: "2026-12-14" }, { petId: 3, today: TODAY, now: MORNING });
    expect(routine.medicalCareItems[0].reminderTiming).toBe("on_due");
  });

  it("a medication reminder is a daily dose course from today at the usual times", () => {
    const routine = reminderRoutine(
      "medications",
      { name: "Apoquel", dose: "16 mg", frequency: "twice a day", startDate: "2026-11-01" },
      { petId: 3, today: TODAY, now: MORNING },
    );
    expect(routine.medicalCareItems[0]).toMatchObject({
      type: "medication",
      name: "Apoquel",
      dose: "16 mg",
      frequency: "daily",
      times: ["08:00", "20:00"],
      startDate: TODAY,
    });
  });

  it("nothing for an expired vaccine or an unclear frequency", () => {
    expect(reminderRoutine("vaccinations", { name: "Rabies", expiresOn: "2026-01-01" }, { petId: 3, today: TODAY })).toBeNull();
    expect(reminderRoutine("medications", { name: "Apoquel", frequency: "as needed" }, { petId: 3, today: TODAY })).toBeNull();
  });
});
