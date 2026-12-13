import { describe, it, expect } from "vitest";
import {
  isValidGtin,
  isValidCuit,
  isValidDni,
  parseRveInput,
  validUntilFor,
  missingForRegistry,
  buildRvePayload,
  ageFrom,
} from "./rve";

describe("identifiers", () => {
  it("GTIN check digit", () => {
    expect(isValidGtin("7790001000019")).toBe(true);
    expect(isValidGtin("7790001000010")).toBe(false);
    expect(isValidGtin("96385074")).toBe(true); // GTIN-8
    expect(isValidGtin("123")).toBe(false);
  });
  it("CUIT mod-11", () => {
    expect(isValidCuit("20-12345678-6")).toBe(true);
    expect(isValidCuit("20123456786")).toBe(true);
    expect(isValidCuit("20123456780")).toBe(false);
    expect(isValidCuit("2012345678")).toBe(false);
  });
  it("DNI 7-8 digits, dots allowed", () => {
    expect(isValidDni("30.123.456")).toBe(true);
    expect(isValidDni("1234567")).toBe(true);
    expect(isValidDni("12")).toBe(false);
    expect(isValidDni("30a123456")).toBe(false);
  });
});

describe("parseRveInput", () => {
  const now = new Date("2026-12-13T12:00:00Z");
  it("everything optional: an empty body is valid and stores nulls", () => {
    const { fields, errors } = parseRveInput({}, { now });
    expect(errors).toEqual([]);
    expect(fields.rve_type).toBeNull();
    expect(fields.valid_until).toBeNull();
  });
  it("validity per type (Res. 654 Art. 18)", () => {
    expect(validUntilFor("companion", now)).toBe("2027-01-12T12:00:00.000Z");
    expect(validUntilFor("acquisition", now)).toBe("2027-01-27T12:00:00.000Z");
    expect(validUntilFor("treatment", now)).toBeNull();
  });
  it("rejects unknown type, bad count, owner number without a type", () => {
    const { errors } = parseRveInput({ rve_type: "x", animal_count: "0", owner_doc_number: "30123456" });
    expect(errors).toEqual(expect.arrayContaining(["rve_type", "animal_count", "owner_doc"]));
  });
  it("a passport keeps its letters", () => {
    const { fields, errors } = parseRveInput({ owner_doc_type: "passport", owner_doc_number: "AB123456" });
    expect(errors).toEqual([]);
    expect(fields.owner_doc_number).toBe("AB123456");
  });
});

describe("registry readiness", () => {
  const rx = {
    rx_uid: "11111111-1111-4111-8111-111111111111",
    rve_type: "companion",
    issued_at: "2026-12-13T12:00:00Z",
    prescriber_license_number: "MP 1234",
    prescriber_license_jurisdiction: "Buenos Aires",
    prescriber_cuit: "20123456786",
    owner_doc_type: "dni",
    owner_doc_number: "30123456",
    drug_name: "Amoxicilina",
    product_presentation: "Comprimidos 250 mg x 10",
    quantity: "1 caja",
    dose: "1 comprimido",
    frequency: "cada 12 h",
    duration: "7 días",
    route: "oral",
    product_gtin: "7790001000019",
  };
  const pet = { name: "Luna", species: "dog", breed: "Mestiza", birthday: "2022-06-01" };

  it("a complete companion RVE is ready; a missing type or field is listed", () => {
    expect(missingForRegistry(rx, pet)).toEqual([]);
    expect(missingForRegistry({ ...rx, route: "" }, pet)).toEqual(["route"]);
    expect(missingForRegistry({ ...rx, rve_type: null }, pet)).toEqual(["rve_type"]);
    expect(missingForRegistry(rx, { species: "dog" })).toEqual(["pet_name"]);
  });

  it("builds the neutral pawpi.rve.v1 payload", () => {
    const p = buildRvePayload({ rx, pet, provider: { name: "Vet Sur" }, now: new Date("2026-12-13T12:00:00Z") });
    expect(p.schema).toBe("pawpi.rve.v1");
    expect(p.rxUid).toBe(rx.rx_uid);
    expect(p.prescriber).toMatchObject({ cuit: "20123456786", establishment: "Vet Sur" });
    expect(p.animal).toMatchObject({ name: "Luna", species: "dog", age: { years: 4, months: 6 } });
    expect(p.items[0]).toMatchObject({ name: "Amoxicilina", gtin: "7790001000019", route: "oral" });
  });

  it("age from birthday", () => {
    expect(ageFrom("2026-12-14", new Date("2026-12-13"))).toBeNull();
    expect(ageFrom(null)).toBeNull();
  });
});
