// @vitest-environment node
// What is already on file per guided topic: vaccines told apart by name, preventives by type, the latest dose wins, a
// finished medication course is not "current", and the care types of existing reminders are read from the routines.
import { describe, it, expect } from "vitest";
import { knownTopics, reminderTypesOf } from "./known";

const today = "2026-12-11";

describe("knownTopics", () => {
  it("nothing on file: every topic unknown", () => {
    const out = knownTopics({}, today);
    expect(Object.values(out).every((t) => t.known === false)).toBe(true);
    expect(Object.keys(out)).toEqual(["rabies", "core_vaccine", "deworming", "flea_tick", "food", "walks", "weight", "medications", "allergies", "conditions"]);
  });

  it("reads each topic from its rows", () => {
    const out = knownTopics(
      {
        vaccinations: [
          { name: "Antirrábica", date_given: "2025-03-01", expires_on: "2026-03-01" },
          { name: "Rabies", date_given: "2026-03-02", expires_on: "2027-03-02" },
          { name: "Séxtuple", date_given: "2026-01-10", expires_on: null },
          { name: "Bordetella", date_given: "2026-02-01", expires_on: null },
        ],
        preventives: [
          { product_name: "Drontal", treatment_type: "deworming", last_given: "2026-10-01", next_due: "2027-01-01" },
          { product_name: "NexGard", treatment_type: "flea_tick", last_given: "2026-12-01", next_due: "2027-01-01" },
        ],
        routines: [{ routine_type: "feeding" }, { routine_type: "feeding" }],
        reminderTypes: ["flea_tick"],
        weight: { weight: "12.4", weight_unit: "kg", date: "2026-12-01" },
        medications: [{ name: "Antibiótico", end_date: "2026-11-01" }, { name: "Apoquel", end_date: null }],
        allergies: [{ allergen: "pollo" }],
        conditions: [],
      },
      today,
    );
    expect(out.rabies).toEqual({ known: true, last: "2026-03-02", due: "2027-03-02", reminder: false });
    expect(out.core_vaccine).toMatchObject({ known: true, last: "2026-01-10", due: null });
    expect(out.deworming).toMatchObject({ known: true, product: "Drontal", reminder: false });
    expect(out.flea_tick).toMatchObject({ known: true, product: "NexGard", reminder: true });
    expect(out.food).toEqual({ known: true, count: 2 });
    expect(out.walks).toEqual({ known: false });
    expect(out.weight).toEqual({ known: true, value: 12.4, unit: "kg", date: "2026-12-01" });
    expect(out.medications).toEqual({ known: true, names: ["Apoquel"] });
    expect(out.allergies).toEqual({ known: true, names: ["pollo"] });
    expect(out.conditions).toEqual({ known: false });
  });

  it("a finished medication course or a zero weight is not known", () => {
    const out = knownTopics({ medications: [{ name: "X", end_date: "2026-01-01" }], weight: { weight: 0 } }, today);
    expect(out.medications.known).toBe(false);
    expect(out.weight.known).toBe(false);
  });
});

describe("reminderTypesOf", () => {
  it("the care types inside Medical Care routines only", () => {
    expect(
      reminderTypesOf([
        { routine_type: "medical_care", medical_care_details: { medicalCareItems: [{ type: "vaccine" }, { type: "deworming" }] } },
        { routine_type: "feeding", medical_care_details: { medicalCareItems: [{ type: "flea_tick" }] } },
        { routine_type: "medical_care", medical_care_details: null },
      ]).sort(),
    ).toEqual(["deworming", "vaccine"]);
  });
});
