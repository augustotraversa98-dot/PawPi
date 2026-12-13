import { describe, it, expect } from "vitest";

// The clinic file's pure helpers (migration 0210). These decide what an import is allowed to put in the database,
// so the cases here are the ones a real vet export throws at us: commas for decimals, "SI" for yes, dates that do
// not exist, and notes longer than any column.
import {
  DOC_TYPES,
  SEXES,
  TREATMENT_KINDS,
  clinicUnavailableResponse,
  date,
  email,
  isMissingClinicTable,
  normalizeClient,
  normalizePatient,
  normalizeTreatment,
  normalizeVisit,
  oneOf,
  searchPattern,
  text,
  tristate,
  weight,
} from "./clinicFile";

describe("text", () => {
  it("trims, and turns anything empty into null", () => {
    expect(text("  Mango  ")).toBe("Mango");
    expect(text("   ")).toBeNull();
    expect(text("")).toBeNull();
    expect(text(null)).toBeNull();
    expect(text(undefined)).toBeNull();
  });

  it("cuts a long value instead of refusing it, so one chatty note cannot fail an import", () => {
    expect(text("a".repeat(500))).toHaveLength(120);
    expect(text("a".repeat(500), 4000)).toHaveLength(500);
  });

  it("keeps a number or other scalar as its text", () => {
    expect(text(12345)).toBe("12345");
  });
});

describe("date", () => {
  it("accepts a real YYYY-MM-DD date", () => {
    expect(date("2026-02-28")).toBe("2026-02-28");
    expect(date(" 2024-02-29 ")).toBe("2024-02-29"); // a leap year
  });

  it("refuses a date that does not exist, rather than letting Postgres reject the whole row", () => {
    expect(date("2026-02-30")).toBeNull();
    expect(date("2023-02-29")).toBeNull();
    expect(date("2026-13-01")).toBeNull();
    expect(date("2026-00-10")).toBeNull();
  });

  it("refuses the other formats a spreadsheet produces", () => {
    expect(date("28/02/2026")).toBeNull();
    expect(date("2026-2-8")).toBeNull();
    expect(date("hoy")).toBeNull();
    expect(date("")).toBeNull();
    expect(date(null)).toBeNull();
  });
});

describe("weight", () => {
  it("reads a comma as a decimal point, the way a Spanish-language export writes it", () => {
    expect(weight("12,5")).toBe(12.5);
    expect(weight("12.5")).toBe(12.5);
    expect(weight(3)).toBe(3);
  });

  it("rounds to two decimals", () => {
    expect(weight("4.567")).toBe(4.57);
  });

  it("refuses nonsense and anything outside a plausible range", () => {
    expect(weight(0)).toBeNull();
    expect(weight(-2)).toBeNull();
    expect(weight(1000)).toBeNull();
    expect(weight("muy gordo")).toBeNull();
    expect(weight("")).toBeNull();
    expect(weight(null)).toBeNull();
  });
});

describe("oneOf", () => {
  it("matches case-insensitively and refuses anything off the list", () => {
    expect(oneOf("DNI", DOC_TYPES)).toBe("dni");
    expect(oneOf(" Male ", SEXES)).toBe("male");
    expect(oneOf("macho", SEXES)).toBeNull();
    expect(oneOf(null, SEXES)).toBeNull();
  });
});

describe("tristate", () => {
  it("knows yes and no in both languages", () => {
    for (const yes of [true, "true", "si", "sí", "SI", "yes", "1"]) expect(tristate(yes)).toBe(true);
    for (const no of [false, "false", "no", "NO", "0"]) expect(tristate(no)).toBe(false);
  });

  it("keeps 'we do not know' apart from 'no'", () => {
    expect(tristate(null)).toBeNull();
    expect(tristate("")).toBeNull();
    expect(tristate(undefined)).toBeNull();
    expect(tristate("quizás")).toBeNull();
  });
});

describe("email", () => {
  it("lower-cases a plausible address", () => {
    expect(email(" Ana@Example.COM ")).toBe("ana@example.com");
  });

  it("drops anything that cannot be an address", () => {
    expect(email("ana(at)example.com")).toBeNull();
    expect(email("ana@example")).toBeNull();
    expect(email("sin mail")).toBeNull();
    expect(email("")).toBeNull();
  });
});

describe("normalizeClient", () => {
  it("needs a name and nothing else", () => {
    expect(normalizeClient({ name: "  " })).toEqual({ error: "name_required" });
    expect(normalizeClient({}).error).toBe("name_required");
    expect(normalizeClient({ name: "María González" }).client).toEqual({
      name: "María González",
      doc_type: null,
      doc_number: null,
      phone: null,
      email: null,
      address: null,
      notes: null,
      balance_note: null,
    });
  });

  it("keeps the document number only when the type is one we know", () => {
    expect(normalizeClient({ name: "Ana", doc_type: "dni", doc_number: "30111222" }).client).toMatchObject({
      doc_type: "dni",
      doc_number: "30111222",
    });
    // A number with no recognised type would dedupe against the wrong people, so it is dropped with the type.
    expect(normalizeClient({ name: "Ana", doc_type: "libreta", doc_number: "30111222" }).client).toMatchObject({
      doc_type: null,
      doc_number: null,
    });
  });

  it("carries the balance across as a note, not as a ledger", () => {
    expect(normalizeClient({ name: "Ana", balance_note: "Debe $4.500 al 01/12" }).client.balance_note).toBe(
      "Debe $4.500 al 01/12",
    );
  });
});

describe("normalizePatient", () => {
  it("needs a name, and normalises the rest", () => {
    expect(normalizePatient({ name: "" }).error).toBe("name_required");
    const { patient } = normalizePatient({
      name: " Mango ",
      species: "Perro",
      breed: "Labrador",
      sex: "MALE",
      birth_date: "2019-07-04",
      weight_kg: "28,4",
      neutered: "si",
      notes: "Alérgico al pollo",
      internal_notes: "El dueño discute los precios",
    });
    expect(patient).toMatchObject({
      name: "Mango",
      species: "Perro",
      sex: "male",
      birth_date: "2019-07-04",
      weight_kg: 28.4,
      neutered: true,
      notes: "Alérgico al pollo",
      internal_notes: "El dueño discute los precios",
    });
  });

  it("never invents a value for a field the clinic left empty", () => {
    const { patient } = normalizePatient({ name: "Mango" });
    expect(patient.species).toBeNull();
    expect(patient.sex).toBeNull();
    expect(patient.neutered).toBeNull();
    expect(patient.birth_date).toBeNull();
    expect(patient.weight_kg).toBeNull();
    expect(patient.deceased_on).toBeNull();
  });

  it("does not set pet_id or claimed_at: a patient becomes a pet only when its owner claims it", () => {
    const { patient } = normalizePatient({ name: "Mango", pet_id: 9, claimed_at: "2026-01-01" });
    expect(patient).not.toHaveProperty("pet_id");
    expect(patient).not.toHaveProperty("claimed_at");
  });
});

describe("normalizeVisit", () => {
  it("needs a date, because a visit with no date cannot sit anywhere in a history", () => {
    expect(normalizeVisit({ reason: "Control" }).error).toBe("visit_date_required");
    expect(normalizeVisit({ visit_date: "32/01/2026" }).error).toBe("visit_date_required");
  });

  it("keeps the whole consultation", () => {
    const { visit } = normalizeVisit({
      visit_date: "2026-11-02",
      reason: "Vómitos",
      exam: "Abdomen blando",
      diagnosis: "Gastritis",
      plan: "Ayuno 12 h",
      vet_name: "Dra. Florencia",
      weight_kg: "28,4",
    });
    expect(visit).toMatchObject({
      visit_date: "2026-11-02",
      reason: "Vómitos",
      diagnosis: "Gastritis",
      vet_name: "Dra. Florencia",
      weight_kg: 28.4,
    });
  });
});

describe("normalizeTreatment", () => {
  it("needs a name and a kind we know", () => {
    expect(normalizeTreatment({ kind: "vaccine" }).error).toBe("name_required");
    expect(normalizeTreatment({ name: "Quíntuple" }).error).toBe("kind_invalid");
    expect(normalizeTreatment({ name: "Quíntuple", kind: "vacuna" }).error).toBe("kind_invalid");
    expect(TREATMENT_KINDS).toContain("vaccine");
  });

  it("keeps both dates, which is what the due-date reminder runs on", () => {
    const { treatment } = normalizeTreatment({
      name: "Quíntuple",
      kind: "VACCINE",
      given_on: "2026-03-10",
      next_due_on: "2027-03-10",
      lot: "A-4471",
    });
    expect(treatment).toMatchObject({
      kind: "vaccine",
      name: "Quíntuple",
      given_on: "2026-03-10",
      next_due_on: "2027-03-10",
      lot: "A-4471",
    });
  });

  it("takes a treatment with no date at all: an old record often has only the vaccine's name", () => {
    const { treatment, error } = normalizeTreatment({ name: "Antirrábica", kind: "vaccine" });
    expect(error).toBeUndefined();
    expect(treatment.given_on).toBeNull();
    expect(treatment.next_due_on).toBeNull();
  });
});

describe("isMissingClinicTable", () => {
  it("recognises the missing table before 0210 is applied", () => {
    expect(isMissingClinicTable({ code: "42P01" })).toBe(true);
    expect(isMissingClinicTable({ message: 'relation "clinic_patients" does not exist' })).toBe(true);
  });

  it("does not swallow a different failure", () => {
    expect(isMissingClinicTable({ code: "23505", message: "duplicate key" })).toBe(false);
    expect(isMissingClinicTable(null)).toBe(false);
    expect(isMissingClinicTable(new Error("connection reset"))).toBe(false);
  });
});

describe("clinicUnavailableResponse", () => {
  it("answers 503 with a code the panel can act on, not a 500", async () => {
    const response = clinicUnavailableResponse();
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe("clinic_file_unavailable");
  });
});

describe("searchPattern", () => {
  it("wraps the term in wildcards", () => {
    expect(searchPattern("mango")).toBe("%mango%");
  });

  it("escapes the wildcards a user types, so '%' searches for a per-cent sign", () => {
    expect(searchPattern("50%")).toBe("%50\\%%");
    expect(searchPattern("a_b")).toBe("%a\\_b%");
    expect(searchPattern("a\\b")).toBe("%a\\\\b%");
  });

  it("survives nothing at all", () => {
    expect(searchPattern(null)).toBe("%%");
    expect(searchPattern(undefined)).toBe("%%");
  });
});
