import { describe, expect, it, vi } from "vitest";

vi.mock("./sql", () => ({ default: () => [] }));
vi.mock("./requestContext", () => ({ withSavepoint: (fn) => fn() }));
vi.mock("./notify", () => ({ safeNotifyIsolated: vi.fn() }));

import { answeredBody, courseDates, isVetPrescribed, keepVetPrescriber, presentPlan, sentBody, shiftTimes, timesEvery } from "./carePlans";

describe("care plan schedules", () => {
  it("every N hours from a first time, within one day", () => {
    expect(timesEvery(12, "08:00")).toEqual(["08:00", "20:00"]);
    expect(timesEvery(8, "22:30")).toEqual(["06:30", "14:30", "22:30"]);
    expect(timesEvery(24, "09:00")).toEqual(["09:00"]);
    expect(timesEvery(5, "08:00")).toBeNull(); // does not divide the day
    expect(timesEvery(12, "8am")).toBeNull();
  });

  it("moving the first time moves the rest", () => {
    expect(shiftTimes(["08:00", "20:00"], "09:30")).toEqual(["09:30", "21:30"]);
    expect(shiftTimes(["06:30", "14:30", "22:30"], "07:00")).toEqual(["07:00", "15:00", "23:00"]);
    expect(shiftTimes(["08:00", "20:00"], "25:00")).toBeNull();
  });

  it("the course runs its full length from acceptance, or from the vet's later start", () => {
    expect(courseDates({ start_date: "2026-12-01", duration_days: 7 }, "2026-12-07")).toEqual({ startDate: "2026-12-07", endDate: "2026-12-13" });
    expect(courseDates({ start_date: "2026-12-10", duration_days: 1 }, "2026-12-07")).toEqual({ startDate: "2026-12-10", endDate: "2026-12-10" });
    expect(courseDates({ start_date: "2026-12-01", duration_days: null }, "2026-12-07")).toEqual({ startDate: "2026-12-07", endDate: null });
  });

  it("a waiting plan past its date reads as expired", () => {
    const row = { id: 1, status: "waiting", expires_at: new Date(Date.now() - 1000).toISOString(), times: [] };
    expect(presentPlan(row).status).toBe("expired");
    expect(presentPlan({ ...row, expires_at: new Date(Date.now() + 60000).toISOString() }).status).toBe("waiting");
  });
});

describe("care plan sentences", () => {
  const plan = { title: "Amoxicillin", dose: "250 mg", times: ["08:00", "20:00"], duration_days: 7 };
  it("in Spanish (voseo) and English", () => {
    expect(sentBody("es", { vetName: "Clínica Norte", petName: "Rex", plan })).toBe(
      "Clínica Norte te mandó un tratamiento para Rex: Amoxicillin (250 mg), 2 veces al día durante 7 días. Revisalo para activar los recordatorios.",
    );
    expect(sentBody("en", { vetName: null, petName: null, plan: { ...plan, dose: null, times: ["08:00"], duration_days: 1 } })).toBe(
      "Your vet sent a treatment for your dog: Amoxicillin, once a day for 1 day. Review it to turn on the reminders.",
    );
    expect(answeredBody("en", { ownerName: "Ana", petName: "Rex", accepted: false, title: "Amoxicillin" })).toBe(
      "Ana declined Rex's treatment: Amoxicillin.",
    );
  });
});

describe("a routine a vet's treatment created", () => {
  const stored = { medicationName: "Amoxicillin", prescribedBy: "Vet Krauss", prescribedByProviderId: 9, carePlanId: 4 };

  it("keeps everything the vet sent through an edit: the owner accepts or declines, never edits", () => {
    const withText = { ...stored, dose: "250 mg", instructions: "With food", endDate: "2026-12-20" };
    const edited = {
      medicationName: "Amoxicilina",
      dose: "1",
      prescribedBy: "Someone else",
      instructions: "Whenever",
      endDate: "",
    };
    expect(keepVetPrescriber(edited, withText)).toEqual(withText);
    expect(keepVetPrescriber(edited, JSON.stringify(stored)).prescribedBy).toBe("Vet Krauss");
    expect(isVetPrescribed(stored)).toBe(true);
    expect(isVetPrescribed(JSON.stringify(stored))).toBe(true);
    expect(isVetPrescribed({ prescribedBy: "Dr. R" })).toBe(false);
    expect(isVetPrescribed(null)).toBe(false);
  });

  it("leaves the owner's own routines alone", () => {
    const edited = { medicationName: "X", prescribedBy: "Dr. Reyes" };
    expect(keepVetPrescriber(edited, { prescribedBy: "Dr. R" })).toBe(edited);
    expect(keepVetPrescriber(edited, null)).toBe(edited);
    expect(keepVetPrescriber(null, stored)).toBeNull();
  });
});
