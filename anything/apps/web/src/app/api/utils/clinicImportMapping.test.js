import { describe, it, expect } from "vitest";

// Reading a vet's export. The cases here are the ones a real file throws at us: Spanish headers, accents,
// abbreviations, day-first dates, one row per vaccine, a subtotal line in the middle. Two things matter most: a
// column is never mapped by a hopeful guess, and no row is ever read as something it is not.
import {
  IMPORT_FIELDS,
  buildDraft,
  clientMatchKeys,
  fileGroupKey,
  groupClients,
  guessMapping,
  inferDateOrder,
  mappedShape,
  patientMatchKeys,
  readDate,
  summarize,
} from "./clinicImportMapping";

const map = (headers) => guessMapping(headers).mapping;

describe("guessMapping", () => {
  it("reads the headers an Argentine vet's spreadsheet actually has", () => {
    const { mapping } = guessMapping([
      "Propietario",
      "DNI",
      "Teléfono",
      "E-mail",
      "Domicilio",
      "Mascota",
      "Especie",
      "Raza",
      "Sexo",
      "F. Nac.",
      "Peso",
      "Microchip",
      "Castrado",
    ]);
    expect(mapping).toMatchObject({
      Propietario: "client.name",
      DNI: "client.doc_number",
      Teléfono: "client.phone",
      "E-mail": "client.email",
      Domicilio: "client.address",
      Mascota: "patient.name",
      Especie: "patient.species",
      Raza: "patient.breed",
      Sexo: "patient.sex",
      "F. Nac.": "patient.birth_date",
      Peso: "patient.weight_kg",
      Microchip: "patient.microchip_id",
      Castrado: "patient.neutered",
    });
  });

  it("reads an English export too", () => {
    expect(map(["Owner", "Pet name", "Species", "Date of birth", "Vaccine", "Next due"])).toMatchObject({
      Owner: "client.name",
      "Pet name": "patient.name",
      Species: "patient.species",
      "Date of birth": "patient.birth_date",
      Vaccine: "treatment.name",
      "Next due": "treatment.next_due_on",
    });
  });

  it("prefers the exact header over a loose one: 'Fecha consulta' is a visit, bare 'Fecha' is the dose", () => {
    const { mapping } = guessMapping(["Fecha consulta", "Fecha"]);
    expect(mapping["Fecha consulta"]).toBe("visit.visit_date");
    expect(mapping.Fecha).toBe("treatment.given_on");
  });

  it("asks rather than guesses when a header fits two fields", () => {
    const { mapping, ambiguous } = guessMapping(["Observaciones"]);
    expect(mapping.Observaciones).toBeNull();
    expect(ambiguous[0].candidates.length).toBeGreaterThan(1);
  });

  it("leaves the second column claiming one field for the vet to place", () => {
    const { mapping, ambiguous } = guessMapping(["Teléfono", "Celular"]);
    expect(mapping["Teléfono"]).toBe("client.phone");
    expect(mapping.Celular).toBeNull();
    expect(ambiguous).toContainEqual({ header: "Celular", candidates: ["client.phone"], takenBy: "client.phone" });
  });

  it("keeps what it has no home for, instead of forcing it somewhere", () => {
    const { mapping, unmapped } = guessMapping(["Mascota", "Nº ficha", "Obra social", ""]);
    expect(mapping.Mascota).toBe("patient.name");
    expect(unmapped).toContain("Nº ficha");
    expect(unmapped).toContain("Obra social");
  });

  it("maps only to fields that exist", () => {
    const { mapping } = guessMapping(Object.keys(map(["Propietario", "Mascota", "Vacuna"])));
    for (const field of Object.values(mapping)) {
      if (field) expect(IMPORT_FIELDS).toContain(field);
    }
  });
});

describe("mappedShape", () => {
  it("says what a mapping can fill", () => {
    const shape = mappedShape(map(["Propietario", "Mascota", "Fecha consulta", "Vacuna"]));
    expect(shape).toEqual({ client: true, patient: true, visit: true, treatment: true, usable: true });
  });

  it("calls a mapping with no name at all unusable", () => {
    expect(mappedShape(map(["Peso", "Color"])).usable).toBe(false);
  });
});

describe("readDate", () => {
  it("reads the formats a vet's file carries, day first", () => {
    expect(readDate("2019-07-04").date).toBe("2019-07-04");
    expect(readDate("04/07/2019").date).toBe("2019-07-04");
    expect(readDate("4-7-2019").date).toBe("2019-07-04");
    expect(readDate("04.07.2019").date).toBe("2019-07-04");
  });

  it("expands a two-digit year on the side of the century it has to be", () => {
    expect(readDate("04/07/19").date).toBe("2019-07-04");
    expect(readDate("04/07/98").date).toBe("1998-07-04");
  });

  it("flags a date that could be read either way, rather than deciding quietly", () => {
    expect(readDate("03/04/2019")).toEqual({ date: "2019-04-03", issue: "date_ambiguous" });
    // 25 cannot be a month, so there is nothing to flag.
    expect(readDate("25/04/2019")).toEqual({ date: "2019-04-25" });
  });

  it("refuses what is not a date", () => {
    expect(readDate("sin fecha").issue).toBe("date_unreadable");
    expect(readDate("32/01/2019").issue).toBe("date_unreadable");
    expect(readDate("")).toEqual({ date: null });
  });
});

describe("buildDraft", () => {
  const MAPPING = map([
    "Propietario",
    "DNI",
    "Teléfono",
    "E-mail",
    "Mascota",
    "Especie",
    "Raza",
    "Sexo",
    "F. Nac.",
    "Peso",
    "Castrado",
    "Vacuna",
    "Fecha",
    "Próxima",
    "Lote",
  ]);

  const ROW = {
    Propietario: "González, María",
    DNI: "30.111.222",
    Teléfono: "11 5555-5555",
    "E-mail": "Maria@Example.com",
    Mascota: "Mango",
    Especie: "Perro",
    Raza: "Labrador",
    Sexo: "Macho",
    "F. Nac.": "04/07/2019",
    Peso: "28,4 kg",
    Castrado: "SI",
    Vacuna: "Antirrábica",
    Fecha: "10/03/2026",
    "Próxima": "10/03/2027",
    Lote: "A-4471",
  };

  it("reads one row of a real-looking file whole", () => {
    const draft = buildDraft(ROW, MAPPING);
    expect(draft.client).toMatchObject({
      name: "González, María",
      doc_type: "dni",
      doc_number: "30.111.222",
      phone: "11 5555-5555",
      email: "Maria@Example.com",
    });
    expect(draft.patient).toMatchObject({
      name: "Mango",
      species: "Perro",
      breed: "Labrador",
      sex: "male",
      birth_date: "2019-07-04",
      weight_kg: 28.4,
      neutered: true,
    });
    expect(draft.treatment).toMatchObject({
      kind: "vaccine",
      name: "Antirrábica",
      given_on: "2026-03-10",
      next_due_on: "2027-03-10",
      lot: "A-4471",
    });
    expect(draft.blocking).toBe(false);
  });

  it("proposes the codes rather than writing them, and only from what it is sure of", () => {
    const draft = buildDraft(ROW, MAPPING);
    expect(draft.proposed).toEqual({ species_key: "dog", vaccine_key: "rabies" });
    // The proposal lives apart from the record, so the route cannot store it without the vet confirming.
    expect(draft.patient.species_key).toBeUndefined();
  });

  it("never splits a full name into first and last", () => {
    expect(buildDraft({ Propietario: "FLIA GONZALEZ" }, MAPPING).client.name).toBe("FLIA GONZALEZ");
  });

  it("joins a first and last name when the file keeps them apart", () => {
    const m = map(["Apellido", "Nombre propietario", "Mascota"]);
    const draft = buildDraft({ Apellido: "González", "Nombre propietario": "María", Mascota: "Mango" }, m);
    expect(draft.client.name).toBe("María González");
  });

  it("reads a CUIT by its shape when the file does not say which document it is", () => {
    expect(buildDraft({ Propietario: "Ana", DNI: "20-12345678-9" }, MAPPING).client.doc_type).toBe("cuit");
    expect(buildDraft({ Propietario: "Ana", DNI: "30111222" }, MAPPING).client.doc_type).toBe("dni");
  });

  it("keeps a document number it cannot type, and says so", () => {
    const draft = buildDraft({ Propietario: "Ana", DNI: "AB-1234" }, MAPPING);
    expect(draft.client.doc_number).toBe("AB-1234");
    expect(draft.issues).toContainEqual({ field: "client.doc_type", code: "doc_type_unknown" });
  });

  it("flags what it could not read instead of leaving an empty cell", () => {
    const draft = buildDraft(
      { ...ROW, Peso: "gordo", Sexo: "?", Castrado: "tal vez", "F. Nac.": "sin datos", "E-mail": "maria(at)example.com" },
      MAPPING,
    );
    const codes = draft.issues.map((i) => i.code);
    expect(codes).toContain("weight_unreadable");
    expect(codes).toContain("sex_unreadable");
    expect(codes).toContain("yes_no_unreadable");
    expect(codes).toContain("date_unreadable");
    expect(codes).toContain("email_invalid");
    expect(draft.client.email).toBeNull();
    // The animal is still imported: a bad weight is not a reason to lose a patient.
    expect(draft.patient.name).toBe("Mango");
  });

  it("takes an animal with no owner: an old export often has one and not the other", () => {
    const draft = buildDraft({ Mascota: "Mango", Especie: "Gato" }, MAPPING);
    expect(draft.client).toBeNull();
    expect(draft.patient.name).toBe("Mango");
    expect(draft.proposed.species_key).toBe("cat");
    expect(draft.blocking).toBe(false);
  });

  it("marks a subtotal or an empty line as nothing to import", () => {
    const draft = buildDraft({ Peso: "TOTAL", Lote: "" }, MAPPING);
    expect(draft.blocking).toBe(true);
    expect(draft.issues).toContainEqual({ field: "row", code: "row_empty" });
  });

  it("works out that a row is a vaccine from the column it came from", () => {
    const m = map(["Mascota", "Vacuna", "Fecha"]);
    const draft = buildDraft({ Mascota: "Mango", Vacuna: "Puppy DP", Fecha: "10/03/2026" }, m);
    expect(draft.treatment.kind).toBe("vaccine");
    // A name the vaccine list does not know keeps no key, and asks.
    expect(draft.proposed.vaccine_key).toBeUndefined();
    expect(draft.issues).toContainEqual({ field: "treatment.name", code: "vaccine_key_unknown", value: "Puppy DP" });
  });

  it("asks about a bare \"Nombre\", which is the person in one export and the animal in another", () => {
    const { mapping, ambiguous, unmapped } = guessMapping(["Nombre", "DNI", "Telefono"]);
    expect(mapping.Nombre).toBeNull();
    expect(ambiguous).toContainEqual({ header: "Nombre", candidates: ["client.name", "patient.name"] });
    expect(unmapped).not.toContain("Nombre");
  });

  it("still reads a qualified name column on its own, because it says whose name it is", () => {
    const { mapping, ambiguous } = guessMapping(["Nombre mascota", "Nombre propietario"]);
    expect(mapping["Nombre mascota"]).toBe("patient.name");
    expect(ambiguous).toEqual([]);
  });

  it("offers a near spelling as a question and never as a stored code", () => {
    const m = map(["Mascota", "Vacuna", "Fecha"]);
    const draft = buildDraft({ Mascota: "Mango", Vacuna: "antirravica", Fecha: "10/03/2026" }, m);
    // The commit writes `vaccine_key` only. A suggestion rides in its own field so the screen can ask the vet.
    expect(draft.proposed.vaccine_key).toBeUndefined();
    expect(draft.proposed.vaccine_key_suggested).toBe("rabies");
    expect(draft.issues).toContainEqual({
      field: "treatment.name",
      code: "vaccine_key_suggested",
      value: "antirravica",
    });
    expect(draft.blocking).toBe(false);
  });

  it("keeps the spellings a clinic really uses for a rabies dose out of the review queue", () => {
    const m = map(["Mascota", "Vacuna", "Fecha"]);
    for (const written of ["rábica", "anti-rábica", "Vacuna antirrábica anual"]) {
      const draft = buildDraft({ Mascota: "Mango", Vacuna: written, Fecha: "10/03/2026" }, m);
      expect(draft.proposed.vaccine_key).toBe("rabies");
    }
  });

  it("reads a deworming as what it is", () => {
    const m = map(["Mascota", "Tratamiento", "Tipo tratamiento"]);
    const draft = buildDraft({ Mascota: "Mango", Tratamiento: "Drontal", "Tipo tratamiento": "Desparasitación" }, m);
    expect(draft.treatment.kind).toBe("deworming");
    expect(draft.proposed.vaccine_key).toBeUndefined();
  });

  it("proposes a visit type and the systems a diagnosis names", () => {
    const m = map(["Mascota", "Fecha consulta", "Motivo", "Diagnóstico"]);
    const draft = buildDraft(
      { Mascota: "Mango", "Fecha consulta": "02/11/2026", Motivo: "Control anual", "Diagnóstico": "Insuficiencia renal" },
      m,
    );
    expect(draft.visit.visit_date).toBe("2026-11-02");
    expect(draft.proposed.visit_type).toBe("checkup");
    expect(draft.proposed.body_systems).toEqual(["kidney"]);
  });

  it("says when a consultation has no date to sit on", () => {
    const m = map(["Mascota", "Motivo"]);
    const draft = buildDraft({ Mascota: "Mango", Motivo: "Vómitos" }, m);
    expect(draft.visit).toBeNull();
    expect(draft.issues).toContainEqual({ field: "visit.visit_date", code: "visit_date_missing" });
  });

  it("flags a date that could be read either way, on the row that carries it", () => {
    const draft = buildDraft({ ...ROW, Fecha: "03/04/2026" }, MAPPING);
    expect(draft.treatment.given_on).toBe("2026-04-03");
    expect(draft.issues).toContainEqual({ field: "treatment.given_on", code: "date_ambiguous", value: "03/04/2026" });
  });
});

describe("dates, which a clinic export writes five different ways", () => {
  it("refuses a day that does not exist instead of rolling it forward", () => {
    // 2024-02-30 was being stored as 1 March: a day the vet never wrote, in a medical record.
    expect(readDate("2024-02-30")).toEqual({ date: null, issue: "date_unreadable" });
    expect(readDate("30/02/2024")).toEqual({ date: null, issue: "date_unreadable" });
    expect(readDate("2024-02-29")).toEqual({ date: "2024-02-29" }); // a real leap day
    expect(readDate("2023-02-29")).toEqual({ date: null, issue: "date_unreadable" });
  });

  it("reads an Excel date cell, which arrives as a serial number and not as text", () => {
    expect(readDate(45432).date).toBe("2024-05-20");
    expect(readDate(45432.375).date).toBe("2024-05-20"); // a date with a time on it
    // A bare year is not a date.
    expect(readDate(2024).date).toBeNull();
  });
});

describe("finding the same person and animal twice", () => {
  it("matches by document, then email, then a phone that agrees with the name", () => {
    expect(
      clientMatchKeys({ name: "María González", doc_number: "30.111.222", email: "A@B.com", phone: "11 5555-5555" }),
    ).toEqual([
      { by: "doc_number", value: "30111222" },
      { by: "email_name", value: "a@b.com", name: "maria gonzalez" },
      { by: "phone_name", value: "1155555555", name: "maria gonzalez" },
    ]);
  });

  it("NEVER matches an existing person on a name alone, because strangers share one", () => {
    // Two different clients called María González, each with a Luna, were merged into one animal with both
    // histories. A name identifies nobody.
    expect(clientMatchKeys({ name: "María González" })).toEqual([]);
    expect(clientMatchKeys({ name: "Ana", doc_number: "12", phone: "123" })).toEqual([]);
  });

  it("will not match a shared mailbox unless the name agrees too", () => {
    // A couple answer one address and are still two people: the key case from the clinic's own "do not mix" list.
    expect(clientMatchKeys({ email: "casa@example.com" })).toEqual([]);
    expect(clientMatchKeys({ name: "Juan", email: "Casa@Example.com" })).toEqual([
      { by: "email_name", value: "casa@example.com", name: "juan" },
    ]);
  });

  it("will not match a household phone unless the name agrees too", () => {
    expect(clientMatchKeys({ phone: "11 5555-5555" })).toEqual([]);
    expect(clientMatchKeys({ name: "Juan", phone: "1155555555" })).toEqual([
      { by: "phone_name", value: "1155555555", name: "juan" },
    ]);
  });

  it("still groups the rows of ONE file onto one person, which is a different question", () => {
    // 40 rows of one export reading "María González" are that one person; the clinic exported them together.
    expect(fileGroupKey({ name: "María González" })).toBe("name:maria gonzalez");
    expect(fileGroupKey({ name: "María González", doc_number: "30.111.222" })).toBe("doc:30111222");
    expect(fileGroupKey({ name: "Ana", email: "A@B.com" })).toBe("email:a@b.com");
    expect(fileGroupKey({ name: "Ana", phone: "1155555555" })).toBe("phone:1155555555|ana");
    expect(fileGroupKey({})).toBeNull();
  });

  it("matches an animal by chip, or by its owner and its name", () => {
    expect(patientMatchKeys({ name: "Mango", microchip_id: "982000123" }, "30111222")[0]).toEqual({
      by: "microchip_id",
      value: "982000123",
    });
    expect(patientMatchKeys({ name: "Mango" }, "30111222")).toEqual([{ by: "name", value: "30111222|mango" }]);
    expect(patientMatchKeys({}, "x")).toEqual([]);
  });
});

describe("summarize", () => {
  it("counts people and animals once, however many rows they take", () => {
    const mapping = map(["Propietario", "DNI", "Mascota", "Vacuna", "Fecha"]);
    const rows = [
      { Propietario: "Ana", DNI: "30111222", Mascota: "Mango", Vacuna: "Antirrábica", Fecha: "10/03/2026" },
      { Propietario: "Ana", DNI: "30111222", Mascota: "Mango", Vacuna: "Quíntuple", Fecha: "10/03/2026" },
      { Propietario: "Ana", DNI: "30111222", Mascota: "Nina", Vacuna: "Antirrábica", Fecha: "11/03/2026" },
      { Peso: "TOTAL" },
    ];
    const summary = summarize(rows.map((row) => buildDraft(row, mapping)));
    expect(summary).toMatchObject({ rows: 4, clients: 1, patients: 2, treatments: 3, empty: 1 });
  });

  it("counts the rows that need the vet's attention", () => {
    const mapping = map(["Mascota", "Peso"]);
    const summary = summarize([
      buildDraft({ Mascota: "Mango", Peso: "28" }, mapping),
      buildDraft({ Mascota: "Nina", Peso: "gordita" }, mapping),
    ]);
    expect(summary.flagged).toBe(1);
  });
});

describe("a person named and nothing else", () => {
  const mapping = map(["Propietario", "Mascota"]);

  it("says so on the row, because rows of one file are then joined on the name alone", () => {
    const draft = buildDraft({ Propietario: "Luna Fernández", Mascota: "Mango" }, mapping);
    expect(draft.issues).toContainEqual({ field: "client.name", code: "client_name_only", value: "Luna Fernández" });
  });

  it("says nothing when a document, an email or a phone identifies them", () => {
    const withDoc = map(["Propietario", "DNI", "Mascota"]);
    const draft = buildDraft({ Propietario: "Luna Fernández", DNI: "30111222", Mascota: "Mango" }, withDoc);
    expect(draft.issues.map((i) => i.code)).not.toContain("client_name_only");
  });

  it("counts the people the commit will really write, not one per row", () => {
    // Two rows, one name, no identifiers: the commit joins them, so the preview must promise ONE person, flagged.
    const drafts = [
      buildDraft({ Propietario: "Luna Fernández", Mascota: "Mango" }, mapping),
      buildDraft({ Propietario: "Luna Fernández", Mascota: "Nina" }, mapping),
    ];
    expect(summarize(drafts)).toMatchObject({ clients: 1, patients: 2, flagged: 2 });
  });
});

describe("inferDateOrder", () => {
  const mapping = map(["Mascota", "Vacuna", "Fecha"]);
  const row = (fecha) => ({ Mascota: "Mango", Vacuna: "Antirrábica", Fecha: fecha });

  it("reads the whole file before deciding, so one unambiguous date settles the rest", () => {
    // 25/12 can only be day-first; 03/04 on its own could be either.
    expect(inferDateOrder([row("03/04/2026"), row("25/12/2026")], mapping)).toBe(true);
    expect(inferDateOrder([row("03/04/2026"), row("12/25/2026")], mapping)).toBe(false);
  });

  it("says it cannot tell when the file contradicts itself, rather than silently picking one", () => {
    // A merged export with both conventions in it: every date stays flagged for the vet to confirm.
    expect(inferDateOrder([row("25/12/2026"), row("12/25/2026")], mapping)).toBeNull();
  });

  it("says it cannot tell when nothing in the file is unambiguous", () => {
    expect(inferDateOrder([row("03/04/2026"), row("01/02/2026")], mapping)).toBeNull();
    expect(inferDateOrder([], mapping)).toBeNull();
    expect(inferDateOrder([row(""), row("no es una fecha")], mapping)).toBeNull();
  });

  it("feeds buildDraft, so a file we understand stops flagging every single date", () => {
    const rows = [row("03/04/2026"), row("25/12/2026")];
    const dayFirst = inferDateOrder(rows, mapping);
    expect(dayFirst).toBe(true);

    const flagged = buildDraft(rows[0], mapping);
    expect(flagged.issues).toContainEqual({ field: "treatment.given_on", code: "date_ambiguous", value: "03/04/2026" });

    const settled = buildDraft(rows[0], mapping, { dayFirst });
    expect(settled.treatment.given_on).toBe("2026-04-03");
    expect(settled.issues.some((i) => i.code === "date_ambiguous")).toBe(false);
  });

  it("swaps the parts when the file is month-first, instead of reading the day as the month", () => {
    const draft = buildDraft(row("03/04/2026"), mapping, { dayFirst: false });
    expect(draft.treatment.given_on).toBe("2026-03-04");
    expect(draft.issues.some((i) => i.code === "date_ambiguous")).toBe(false);
  });
});

describe("groupClients, which decides who is the same person inside one file", () => {
  it("joins the same person across rows that identify them differently", () => {
    // The 437-vs-241 bug: the clinic wrote the document on some rows and only the e-mail on others, so one person
    // came out as three.
    const keys = groupClients([
      { name: "María Gómez", doc_number: "30.111.222" },
      { name: "María Gómez", email: "maria@example.com" },
      { name: "María Gómez", doc_number: "30111222", email: "maria@example.com" },
      { name: "María Gómez" },
    ]);
    expect(new Set(keys).size).toBe(1);
    // Named after the strongest thing any of them knows, so a later row of the same import finds them.
    expect(keys[0]).toBe("doc:30111222");
  });

  it("keeps two people of the same name apart when their documents differ", () => {
    const keys = groupClients([
      { name: "María González", doc_number: "30111222" },
      { name: "María González", doc_number: "27888999" },
      { name: "María González", doc_number: "30111222" },
    ]);
    expect(keys[0]).not.toBe(keys[1]);
    expect(keys[0]).toBe(keys[2]);
  });

  it("does NOT join a couple who share one mailbox", () => {
    // Straight off the clinic's own "no mezclar" list: one address, two people, each with their own animals.
    const keys = groupClients([
      { name: "Juan Pérez", email: "casa@example.com" },
      { name: "Lucía Pérez", email: "casa@example.com" },
    ]);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("does not let a shared name drag two documents together", () => {
    // Row 3 names nobody but "María González". It may join one of them, never both into one.
    const keys = groupClients([
      { name: "María González", doc_number: "30111222" },
      { name: "María González", doc_number: "27888999" },
      { name: "María González" },
    ]);
    expect(new Set(keys).size).toBe(2);
  });

  it("joins a household phone only when the name agrees", () => {
    const keys = groupClients([
      { name: "Juan Pérez", phone: "11 5555-5555" },
      { name: "Juan Pérez", phone: "1155555555" },
      { name: "Lucía Pérez", phone: "1155555555" },
    ]);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("says nothing about a row that names nobody", () => {
    expect(groupClients([null, { name: "" }, { name: "Ana" }])).toEqual([null, null, "name:ana"]);
    expect(groupClients()).toEqual([]);
  });

  it("counts the people the commit will write, which is what the vet is promised", () => {
    const mapping = map(["Propietario", "DNI", "Email", "Mascota"]);
    const drafts = [
      buildDraft({ Propietario: "María Gómez", DNI: "30111222", Mascota: "Mango" }, mapping),
      buildDraft({ Propietario: "María Gómez", Email: "maria@example.com", Mascota: "Mango" }, mapping),
      buildDraft({ Propietario: "María Gómez", Mascota: "Nina" }, mapping),
    ];
    // One person, two animals — not three people before this and not three now.
    expect(summarize(drafts)).toMatchObject({ clients: 1, patients: 2 });
  });
});
