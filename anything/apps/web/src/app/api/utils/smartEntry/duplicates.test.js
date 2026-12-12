import { describe, expect, it } from "vitest";
import { describeDuplicate, duplicateQuestion, findDuplicate, markDuplicates } from "./duplicates";

const TODAY = "2026-12-11";
const vaccine = (fields, extra = {}) => ({ id: "i1", type: "vaccination", pet_id: 7, fields, ...extra });
const rabiesOnFile = { id: 41, name: "Antirrábica", date_given: "2026-12-10", created_by_user_id: 2, created_by_name: "Ana" };

describe("findDuplicate", () => {
  it("matches the same vaccine by family across languages, within the window", () => {
    expect(findDuplicate(vaccine({ name: "rabies", date_given: "2026-12-10" }), { vaccinations: [rabiesOnFile] }, TODAY)).toBe(rabiesOnFile);
  });

  it("uses today when the owner said no day", () => {
    expect(findDuplicate(vaccine({ name: "vacuna antirrabica" }), { vaccinations: [rabiesOnFile] }, TODAY)).toBe(rabiesOnFile);
  });

  it("does not match last year's dose or a different vaccine", () => {
    const old = { ...rabiesOnFile, date_given: "2025-12-10" };
    expect(findDuplicate(vaccine({ name: "rabies", date_given: TODAY }), { vaccinations: [old] }, TODAY)).toBeNull();
    expect(findDuplicate(vaccine({ name: "sextuple", date_given: TODAY }), { vaccinations: [rabiesOnFile] }, TODAY)).toBeNull();
  });

  it("matches a running medication, an allergy and a condition by name", () => {
    const rows = {
      medications: [{ id: 1, name: "Apoquel", end_date: null }],
      allergies: [{ id: 2, allergen: "Pollo" }],
      conditions: [{ id: 3, condition: "Otitis" }],
    };
    expect(findDuplicate({ type: "medication", fields: { name: "apoquel" } }, rows, TODAY)?.id).toBe(1);
    expect(findDuplicate({ type: "allergy", fields: { allergen: "pollo" } }, rows, TODAY)?.id).toBe(2);
    expect(findDuplicate({ type: "condition", fields: { condition: "otitis" } }, rows, TODAY)?.id).toBe(3);
    expect(findDuplicate({ type: "medication", fields: { name: "Apoquel" } }, { medications: [{ id: 1, name: "Apoquel", end_date: "2026-11-01" }] }, TODAY)).toBeNull();
  });

  it("matches a preventive treatment of the same kind given days apart", () => {
    const rows = { preventives: [{ id: 5, product_name: "NexGard", treatment_type: "flea_tick", last_given: "2026-12-08" }] };
    expect(findDuplicate({ type: "preventive_treatment", fields: { product_name: "pipeta", treatment_type: "flea_tick", last_given: TODAY } }, rows, TODAY)?.id).toBe(5);
    expect(findDuplicate({ type: "preventive_treatment", fields: { product_name: "NexGard", last_given: "2026-11-01" } }, rows, TODAY)).toBeNull();
  });
});

describe("describeDuplicate / duplicateQuestion", () => {
  it("names who added it, and offers to update only a vaccination the family added", () => {
    const d = describeDuplicate("vaccination", rabiesOnFile, 9);
    expect(d).toEqual({ record_id: 41, name: "Antirrábica", date: "2026-12-10", by: "Ana", by_you: false, can_update: true });
    expect(duplicateQuestion("es", d, null)).toBe("Ana ya cargó Antirrábica el 10/12/2026. ¿Lo salteo, guardo otro o actualizo el que ya está?");
    expect(duplicateQuestion("en", d, "Mango")).toBe("Ana already added Antirrábica for Mango on Dec 10, 2026. Skip it, save another one, or update the one on file?");
  });

  it("says 'you' for the caller's own record and never offers to update a vet's entry", () => {
    const mine = describeDuplicate("vaccination", { ...rabiesOnFile, created_by_user_id: 9, added_by_provider_id: "3" }, 9);
    expect(mine.by_you).toBe(true);
    expect(mine.can_update).toBe(false);
    expect(duplicateQuestion("en", mine, null)).toBe("You already added Antirrábica on Dec 10, 2026. Skip it or save another one?");
    expect(duplicateQuestion("es", mine, null)).toBe("Ya cargaste Antirrábica el 10/12/2026. ¿Lo salteo o guardo otro?");
  });
});

describe("markDuplicates", () => {
  it("marks the repeated item and asks about it before anything else", () => {
    const result = {
      items: [vaccine({ name: "rabies" }), { id: "i1-s", type: "reminder", pet_id: 7, suggested: true, fields: {} }],
      questions: [{ item_id: "i1", field: "date_given", text: "When?" }],
    };
    const out = markDuplicates(result, { 7: { vaccinations: [rabiesOnFile] } }, { today: TODAY, locale: "en", callerId: 9, pets: [{ id: 7, name: "Mango" }] });
    expect(out.items[0].duplicate.record_id).toBe(41);
    expect(out.items[1].duplicate).toBeUndefined();
    expect(out.questions.map((q) => q.field)).toEqual(["duplicate", "date_given"]);
  });

  it("leaves a proposal with nothing on file untouched", () => {
    const result = { items: [vaccine({ name: "rabies" })], questions: [] };
    expect(markDuplicates(result, {}, { today: TODAY, locale: "en", callerId: 9 })).toBe(result);
  });
});
