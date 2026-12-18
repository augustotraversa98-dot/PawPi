import { describe, expect, it, vi } from "vitest";

vi.mock("./sql", () => ({ default: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { clinicPlanFields, presentClinicPlan } from "./clinicCarePlans";

describe("clinicPlanFields", () => {
  it("reads every N hours from the first time, today when no start is given", () => {
    const { fields } = clinicPlanFields({ title: " Amoxicilina ", everyHours: 12, firstTime: "20:00", durationDays: "7" });
    expect(fields).toMatchObject({ kind: "medication", title: "Amoxicilina", times: ["08:00", "20:00"], durationDays: 7 });
    expect(fields.startDate).toBe(new Date().toISOString().slice(0, 10));
  });

  it("refuses what the database would refuse", () => {
    expect(clinicPlanFields({ title: "", everyHours: 12 }).problem).toBe("bad_data");
    expect(clinicPlanFields({ title: "x", everyHours: 5 }).problem).toBe("bad_schedule");
    expect(clinicPlanFields({ title: "x", everyHours: 24, durationDays: 400 }).problem).toBe("bad_data");
  });
});

describe("presentClinicPlan", () => {
  it("shows a waiting one as waiting for the owner to join, and a delivered one as the owner answered", () => {
    expect(presentClinicPlan({ id: 1, clinic_status: "pending", times: [] }).status).toBe("pending");
    expect(presentClinicPlan({ id: 2, clinic_status: "sent", sent_status: "accepted", times: [] }).status).toBe("accepted");
    const old = new Date(Date.now() - 1000).toISOString();
    expect(presentClinicPlan({ id: 3, clinic_status: "sent", sent_status: "waiting", expires_at: old, times: [] }).status).toBe("expired");
  });
});
