import { describe, it, expect } from "vitest";

// Reading a vet's export. The cases here are the ones a real file throws at us: Spanish headers, accents,
// abbreviations, day-first dates, one row per vaccine, a subtotal line in the middle. Two things matter most: a
// column is never mapped by a hopeful guess, and no row is ever read as something it is not.
import {
  IMPORT_FIELDS,
  buildDraft,
  buildDrafts,
  guessMapping,
  isUpcoming,
  mappedShape,
  readDate,
  readTime,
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
    expect(shape).toEqual({ client: true, patient: true, visit: true, treatment: true, appointment: false, usable: true });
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
      email: "maria@example.com",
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
      { ...ROW, Peso: "gordo", Sexo: "no sé", Castrado: "tal vez", "F. Nac.": "sin datos", "E-mail": "maria(at)example.com" },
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

  it("reads a bare \"Nombre\" by its neighbours, and asks when they say nothing", () => {
    const fieldOf = (headers) => guessMapping(headers).mapping.Nombre;
    expect(fieldOf(["Nombre", "DNI", "Telefono"])).toBe("client.name");
    expect(fieldOf(["Apellido", "Nombre", "DNI"])).toBe("client.first_name");
    expect(fieldOf(["ID paciente", "Nombre", "Especie"])).toBe("patient.name");
    const { mapping, ambiguous, unmapped } = guessMapping(["Nombre", "Vacuna"]);
    expect(mapping.Nombre).toBeNull();
    expect(ambiguous).toContainEqual({ header: "Nombre", candidates: ["client.name", "patient.name"] });
    expect(unmapped).not.toContain("Nombre");
  });

  it("keeps loose remarks for the clinic only, and private ones out of the owner's notes", () => {
    const { mapping } = guessMapping(["Mascota", "Fecha consulta", "Motivo", "Observaciones"]);
    expect(mapping.Observaciones).toBe("visit.internal_notes");
    const m = map(["Mascota", "Fecha consulta", "Observaciones consulta"]);
    const visit = (text) => buildDraft({ Mascota: "Mango", "Fecha consulta": "20/03/2025", "Observaciones consulta": text }, m).visit;
    expect(visit("INTERNO: debe 2 consultas")).toMatchObject({ notes: null, internal_notes: "INTERNO: debe 2 consultas" });
    expect(visit("Come bien")).toMatchObject({ notes: "Come bien", internal_notes: null });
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

describe("appointments, conditions and lists of everything", () => {
  const now = { date: "2026-12-14", time: "15:00" };
  const draftOf = (row) => buildDraft(row, guessMapping(Object.keys(row)).mapping, now);

  it("reads the times a clinic writes", () => {
    const times = { 9: "09:00", "9:30": "09:30", "09.30hs": "09:30", "9 y media": "09:30", "3pm": "15:00", "18 hs": "18:00", "3:15 p. m.": "15:15" };
    for (const [written, time] of Object.entries(times)) expect(readTime(written)).toEqual({ time });
    expect(readTime(0.4375)).toEqual({ time: "10:30" }); // an Excel time cell
    for (const bad of ["25:00", "a la tarde", "9:75", "15pm"]) expect(readTime(bad)).toEqual({ time: null, issue: "time_unreadable" });
  });

  it("keeps the day of a date that carries a time", () => {
    expect(readDate("10/05/2024 14:30:00").date).toBe("2024-05-10");
    expect(readDate("2024-05-20T14:30").date).toBe("2024-05-20");
  });

  it("reads an appointment, and tells one still to come from a past or cancelled one", () => {
    const row = {
      Propietario: "Ana Ruiz", DNI: "30111222", Mascota: "Mango", "Fecha turno": "20/12/2026", "Hora turno": "9:30",
      Duración: "45 min", Servicio: "Control", "Estado turno": "Confirmado", Profesional: "Dra. Paz", "Nro. turno": "T-881",
    };
    const { appointment, visit, issues } = draftOf(row);
    expect(appointment).toEqual({
      number: "T-881", date: "2026-12-20", time: "09:30", minutes: 45, service: "Control", status: "scheduled", vet_name: "Dra. Paz", notes: null,
    });
    expect(visit).toBeNull();
    expect(issues).toEqual([]);
    expect(isUpcoming(appointment, now)).toBe(true);
    expect(isUpcoming(draftOf({ ...row, "Estado turno": "Cancelado" }).appointment, now)).toBe(false);
    expect(isUpcoming(draftOf({ ...row, "Fecha turno": "13/12/2026" }).appointment, now)).toBe(false);
    expect(isUpcoming(draftOf({ ...row, "Fecha turno": "14/12/2026" }).appointment, now)).toBe(false); // 9:30 today, now 15:00
    expect(draftOf({ ...row, "Hora turno": "" }).issues).toContainEqual({ field: "appointment.time", code: "appointment_time_missing" });
  });

  it("sends each row of one list of everything to its own place", () => {
    const of = (Tipo, Detalle, Fecha = "10/03/2025") => draftOf({ Fecha, Cliente: "Ana Ruiz", Tel: "1155551234", Paciente: "Mango", Tipo, Detalle });
    expect(of("Consulta", "Vómitos").visit).toMatchObject({ visit_date: "2025-03-10", reason: "Vómitos" });
    expect(of("Cirugía", "Castración").visit.reason).toBe("Cirugía: Castración");
    expect(of("Vacuna", "Antirrábica").treatment).toMatchObject({ kind: "vaccine", name: "Antirrábica", given_on: "2025-03-10" });
    expect(of("Desparasitación", "Drontal").treatment).toMatchObject({ kind: "deworming", name: "Drontal" });
    expect(of("Turno", "Control", "20/12/2026")).toMatchObject({ visit: null, treatment: null, appointment: { date: "2026-12-20", service: "Control" } });
    // No column for the time: it is in the words.
    expect(of("Turno", "Turno 9:30 vacuna", "20/12/2026").appointment).toMatchObject({ time: "09:30", service: "vacuna" });
    expect(of("Turno", "Turno 18:45 hs - Control diabetes", "20/12/2026").appointment).toMatchObject({ time: "18:45", service: "Control diabetes" });
    expect(of("Turno", "Turno 25:00 vacuna", "20/12/2026").appointment).toMatchObject({ time: null, service: "Turno 25:00 vacuna" });
    // A vaccine planned for next week has not been given.
    expect(of("Vacuna", "Séxtuple", "21/12/2026")).toMatchObject({ treatment: null, appointment: { service: "Vacuna: Séxtuple" } });
    expect(of("Otra cosa", "x").issues.map((i) => i.code)).toContain("record_type_unknown");
  });

  it("cleans an email, keeps a second one, and never makes a client of nobody", () => {
    const client = (Email, Propietario = "Ana Ruiz") => draftOf({ Propietario, Email, Mascota: "Mango" }).client;
    expect(client("ana. ruiz @ example.com.").email).toBe("ana.ruiz@example.com");
    expect(client("ana@example.com; trabajo@example.com")).toMatchObject({ email: "ana@example.com", notes: "trabajo@example.com" });
    expect(client("no tiene").email).toBeNull();
    for (const nobody of ["sin dueño", "S/D", "-", ""]) {
      expect(client("", nobody)).toBeNull();
      expect(draftOf({ Propietario: nobody, Mascota: "Mango" }).patient.no_owner).toBe(true);
    }
  });

  it("skips the lines a report adds: headings again, and subtotals", () => {
    expect(draftOf({ Propietario: "Propietario", Mascota: "Mascota", DNI: "DNI" }).blocking).toBe(true);
    expect(draftOf({ Propietario: "Subtotal octubre", Mascota: "" }).blocking).toBe(true);
  });

  it("marks a patient that has died, and does not call it an illness", () => {
    const { patient } = draftOf({ Mascota: "Coco", Condiciones: "ERC estadio 3 - fallecido 08/2024" });
    expect(patient).toMatchObject({ deceased_on: "2024-08-01", conditions: ["ERC estadio 3"] });
    expect(draftOf({ Mascota: "Coco", Condiciones: "Murió 07/2018" }).patient).toMatchObject({ deceased_on: "2018-07-01", deceased_note: "Murió 07/2018", conditions: [] });
    expect(draftOf({ Mascota: "Coco", Condiciones: "Diabetes" }).patient.deceased_on).toBeNull();
  });

  it("does not ask about 03/04 when the same column also says 25/04", () => {
    const rows = (...dates) => dates.map((d) => ({ Mascota: "Mango", "Fecha consulta": d, Motivo: "Control" }));
    const codes = (list) => buildDrafts(list, guessMapping(Object.keys(list[0])).mapping, now).map((d) => d.issues.map((i) => i.code));
    expect(codes(rows("03/04/2019", "25/04/2019"))).toEqual([[], []]);
    expect(codes(rows("03/04/2019", "05/04/2019"))[0]).toEqual(["date_ambiguous"]);
    expect(codes(rows("3/4/19", "25/04/2019"))[0]).toEqual(["date_ambiguous"]);
  });

  it("keeps the words of a consultation whose date cannot be read", () => {
    const { visit, patient, issues } = draftOf({ Mascota: "Mango", "Fecha consulta": "marzo 2019", Motivo: "Otitis", "Diagnóstico": "Otitis externa" });
    expect(visit).toBeNull();
    expect(patient.internal_notes).toBe("[marzo 2019] Otitis · Otitis externa");
    expect(issues.map((i) => i.code)).toContain("visit_date_missing");
  });

  it("refuses a negative weight, and a next dose before the dose", () => {
    expect(draftOf({ Mascota: "M", Peso: "-3" }).patient.weight_kg).toBeNull();
    const { treatment } = draftOf({ Mascota: "M", Vacuna: "Rabia", "Fecha aplicación": "20/05/2025", "Próxima dosis": "20/05/2024" });
    expect(treatment).toMatchObject({ given_on: "2025-05-20", next_due_on: null });
  });

  it("splits conditions and allergies, and 'ninguna' is not one", () => {
    const { patient } = draftOf({ Mascota: "Mango", Condiciones: "Diabetes; Insuficiencia renal; diabetes", Alergias: "Ninguna" });
    expect(patient).toMatchObject({ conditions: ["Diabetes", "Insuficiencia renal"], allergies: [] });
  });

  it("reads a row that only has the old system's numbers", () => {
    const draft = draftOf({ ID_PACIENTE: "77", "Fecha consulta": "10/03/2025", Motivo: "Control" });
    expect(draft.patient).toEqual({ name: null, external_ref: "77" });
    expect(draft.blocking).toBe(false);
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

  it("turns a file written the US way around, but never on one odd date", () => {
    const rows = (...dates) => dates.map((Fecha) => ({ Mascota: "Mango", Vacuna: "Antirrábica", Fecha }));
    const read = (list) =>
      buildDrafts(list, guessMapping(Object.keys(list[0])).mapping).map((d) => [d.treatment?.given_on ?? null, d.issues.map((i) => i.code).filter((c) => /date/.test(c))]);
    expect(read(rows("03/04/2024", "12/25/2024", "01/31/2024", "05/20/2024 10:30"))).toEqual([
      ["2024-03-04", []], ["2024-12-25", []], ["2024-01-31", []], ["2024-05-20", []],
    ]);
    expect(read(rows("03/04/2024", "12/25/2024"))[0]).toEqual(["2024-04-03", ["date_ambiguous"]]);
  });
});
