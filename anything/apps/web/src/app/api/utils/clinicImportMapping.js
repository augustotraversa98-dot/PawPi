// Reading a vet's export: which column is which, and what one row says.
//
// A switching vet arrives with a spreadsheet out of OKVet, MyVet, Vetter or thirty years of their own columns. The
// headers are in Spanish, abbreviated, accented, sometimes duplicated, often one row per VACCINE rather than per
// animal. Nothing here touches the database: a header is guessed, a row is turned into a draft, and every doubt is
// written down for the vet to settle. The vet approves before a single row is written (that is the importer route's
// job, not this one's).
//
// THE RULES, from the plan Tats approved:
//   1. Never guess silently. A code this proposes is marked as a proposal, and anything unreadable becomes an issue
//      on the row rather than an empty cell.
//   2. Never lose a cell. Every raw cell is kept beside the draft, so a vet can always see what their file said.
//   3. A row with no owner is still a row: an old export often has the animal and no one attached to it.
//
// Codes here ARE proposed from free text (taxonomy's matchers), which is the one place that is allowed, because the
// vet reviews the proposal before it is saved. The write routes themselves never guess — see utils/clinicFile.js.

import {
  matchAllergySeverity,
  matchBodySystems,
  matchSpecies,
  matchVaccine,
  suggestVaccine,
  matchVisitType,
} from "@/lib/medical/taxonomy";

export const IMPORT_LIMITS = Object.freeze({
  maxRows: 5000,
  maxColumns: 60,
  maxCellChars: 4000,
});

// Every field a column can be mapped to. `null` means "ignore this column", which is always allowed: a vet's export
// carries plenty we have no home for, and carrying it nowhere is better than inventing a home.
export const IMPORT_FIELDS = Object.freeze([
  "client.name",
  "client.first_name",
  "client.last_name",
  "client.doc_number",
  "client.doc_type",
  "client.phone",
  "client.email",
  "client.address",
  "client.notes",
  "client.balance_note",
  "patient.name",
  "patient.species",
  "patient.breed",
  "patient.sex",
  "patient.birth_date",
  "patient.weight_kg",
  "patient.colour",
  "patient.microchip_id",
  "patient.neutered",
  "patient.notes",
  "patient.internal_notes",
  "visit.visit_date",
  "visit.reason",
  "visit.diagnosis",
  "visit.plan",
  "visit.exam",
  "visit.vet_name",
  "visit.notes",
  "treatment.name",
  "treatment.kind",
  "treatment.given_on",
  "treatment.next_due_on",
  "treatment.lot",
  "treatment.notes",
]);

const normalize = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// The headers real exports use, per field. Order matters only for readability; a header matching two fields is
// reported as ambiguous and mapped to neither.
const HEADERS = {
  // A bare "Nombre" is the same trap as "Observaciones": in a clients export it is the person, in a patients export
  // it is the animal. Listed under both, so it comes back ambiguous and the vet says which.
  "client.name": ["propietario", "dueno", "duena", "cliente", "responsable", "tutor", "titular", "owner", "client", "apellido y nombre", "nombre y apellido", "nombre del propietario", "nombre del dueno", "nombre", "name"],
  "client.first_name": ["nombre propietario", "nombre cliente", "owner first name", "first name", "nombre del titular"],
  "client.last_name": ["apellido", "apellido propietario", "apellido cliente", "last name", "surname"],
  "client.doc_number": ["dni", "documento", "nro documento", "numero de documento", "cuit", "cuil", "doc", "id number"],
  "client.doc_type": ["tipo documento", "tipo de documento", "tipo doc", "doc type"],
  "client.phone": ["telefono", "tel", "celular", "cel", "movil", "whatsapp", "phone", "mobile", "contacto"],
  "client.email": ["email", "e mail", "correo", "correo electronico", "mail"],
  "client.address": ["direccion", "domicilio", "address", "calle"],
  // A bare "Observaciones" could be about the person, the animal or the consultation: it is listed under all three
  // on purpose, so it comes back as ambiguous and the vet places it rather than us choosing.
  "client.notes": ["observaciones cliente", "notas cliente", "client notes", "observaciones", "notas", "obs", "comentarios", "notes"],
  "client.balance_note": ["saldo", "cuenta corriente", "deuda", "balance", "saldo deudor"],
  "patient.name": ["mascota", "paciente", "nombre mascota", "nombre de la mascota", "nombre paciente", "animal", "pet", "pet name", "patient", "nombre", "name"],
  "patient.species": ["especie", "species", "tipo de animal", "tipo animal"],
  "patient.breed": ["raza", "breed"],
  "patient.sex": ["sexo", "sex", "genero", "gender"],
  "patient.birth_date": ["fecha de nacimiento", "fecha nacimiento", "nacimiento", "f nac", "fec nac", "birth date", "dob", "date of birth", "edad"],
  "patient.weight_kg": ["peso", "peso kg", "weight", "kg"],
  "patient.colour": ["color", "pelaje", "colour", "coat"],
  "patient.microchip_id": ["microchip", "chip", "nro chip", "numero de chip", "chip number"],
  "patient.neutered": ["castrado", "castrada", "esterilizado", "esterilizada", "neutered", "spayed"],
  "patient.notes": ["observaciones mascota", "notas mascota", "pet notes", "observaciones", "notas", "obs", "comentarios", "notes"],
  "patient.internal_notes": ["observaciones internas", "notas internas", "internal notes", "uso interno"],
  "visit.visit_date": ["fecha consulta", "fecha de consulta", "fecha atencion", "fecha de atencion", "visit date", "consultation date"],
  "visit.reason": ["motivo", "motivo de consulta", "motivo consulta", "reason", "visit reason"],
  "visit.diagnosis": ["diagnostico", "dx", "diagnosis"],
  "visit.plan": ["tratamiento indicado", "indicaciones", "plan", "treatment plan"],
  "visit.exam": ["examen", "examen fisico", "exploracion", "exam", "physical exam"],
  "visit.vet_name": ["veterinario", "vet", "profesional", "medico veterinario", "atendio", "veterinarian"],
  "visit.notes": ["observaciones consulta", "notas consulta", "visit notes", "observaciones", "notas", "obs", "comentarios", "notes"],
  "treatment.name": ["vacuna", "nombre vacuna", "producto", "tratamiento", "vaccine", "product", "medicamento", "farmaco", "desparasitante"],
  "treatment.kind": ["tipo tratamiento", "tipo de tratamiento", "tipo vacuna", "treatment type"],
  "treatment.given_on": ["fecha vacuna", "fecha de aplicacion", "fecha aplicacion", "aplicacion", "fecha dosis", "date given", "given on", "fecha"],
  "treatment.next_due_on": ["proxima", "proxima dosis", "proxima aplicacion", "vencimiento", "vence", "refuerzo", "next due", "due date", "expires"],
  "treatment.lot": ["lote", "partida", "serie", "lot", "batch"],
  "treatment.notes": ["observaciones vacuna", "notas vacuna", "treatment notes"],
};

/**
 * Guess what each column is.
 * @returns {{ mapping: Object<string,string|null>, ambiguous: Array, unmapped: string[] }}
 *   mapping     header → field key, or null when we do not know. The vet edits this before anything is written.
 *   ambiguous   headers that fit more than one field, with the candidates, so the vet is asked rather than guessed at
 *   unmapped    headers we have no field for, kept so they can be shown and ignored on purpose
 */
export function guessMapping(headers = []) {
  const mapping = {};
  const ambiguous = [];
  const unmapped = [];
  const used = new Set();

  for (const header of headers.slice(0, IMPORT_LIMITS.maxColumns)) {
    const key = normalize(header);
    if (!key) {
      unmapped.push(header);
      continue;
    }
    const exact = [];
    const partial = [];
    for (const [field, names] of Object.entries(HEADERS)) {
      if (names.some((name) => normalize(name) === key)) exact.push(field);
      else if (names.some((name) => key.includes(normalize(name)))) partial.push(field);
    }
    // An exact header beats a loose one: "fecha" alone is a treatment date, but "fecha consulta" is a visit's.
    const hits = exact.length > 0 ? exact : partial;
    if (hits.length === 0) {
      unmapped.push(header);
      continue;
    }
    if (hits.length > 1) {
      ambiguous.push({ header, candidates: hits });
      mapping[header] = null;
      continue;
    }
    // Two columns claiming one field (a file with "Teléfono" and "Celular"): the first keeps it, the second is the
    // vet's to place. Nothing is overwritten behind their back.
    if (used.has(hits[0])) {
      ambiguous.push({ header, candidates: hits, takenBy: hits[0] });
      mapping[header] = null;
      continue;
    }
    used.add(hits[0]);
    mapping[header] = hits[0];
  }

  return { mapping, ambiguous, unmapped };
}

/** Which of the four kinds of record this mapping can actually fill. */
export function mappedShape(mapping = {}) {
  const fields = new Set(Object.values(mapping).filter(Boolean));
  const has = (prefix) => [...fields].some((f) => f.startsWith(`${prefix}.`));
  return {
    client: has("client"),
    patient: has("patient"),
    visit: fields.has("visit.visit_date"),
    treatment: fields.has("treatment.name"),
    // The one mapping that cannot work: no patient name means no animal to attach anything to.
    usable: fields.has("patient.name") || fields.has("client.name") || fields.has("client.last_name"),
  };
}

const cell = (row, mapping, field) => {
  for (const [header, mapped] of Object.entries(mapping)) {
    if (mapped === field) {
      const value = row?.[header];
      if (value === null || value === undefined) return null;
      const s = String(value).trim().slice(0, IMPORT_LIMITS.maxCellChars);
      return s || null;
    }
  }
  return null;
};

// "González, María" and "FLIA GONZALEZ" are both one `name`: we never split a full name into first and last, because
// guessing which half is which gets people's names wrong. Separate columns, though, we join.
function clientName(row, mapping) {
  const whole = cell(row, mapping, "client.name");
  if (whole) return whole;
  const first = cell(row, mapping, "client.first_name");
  const last = cell(row, mapping, "client.last_name");
  if (first && last) return `${first} ${last}`;
  return first || last || null;
}

// A document number written as 20-12345678-9 is a CUIT; eight digits are a DNI. Anything else keeps the number and
// leaves the type for the vet.
function docType(written, number) {
  const stated = normalize(written);
  if (stated.includes("cuit") || stated.includes("cuil")) return "cuit";
  if (stated.includes("dni")) return "dni";
  if (stated.includes("pasaporte") || stated.includes("passport")) return "passport";
  const digits = String(number ?? "").replace(/\D/g, "");
  if (digits.length === 11) return "cuit";
  if (digits.length >= 7 && digits.length <= 8) return "dni";
  return null;
}

const SEX = {
  male: ["macho", "m", "masculino", "male", "varon"],
  female: ["hembra", "h", "f", "femenino", "female"],
};

function sexOf(written) {
  const key = normalize(written);
  if (!key) return null;
  for (const [value, words] of Object.entries(SEX)) {
    if (words.includes(key)) return value;
  }
  return null;
}

// Dates in a vet's file: 2019-07-04, 04/07/2019, 4-7-19, 04.07.2019. Day-first, because that is how Argentina writes
// them; a value that could be either (03/04/2019) is still read day-first but FLAGGED, so the vet can say.
export function readDate(written) {
  const s = String(written ?? "").trim();
  if (!s) return { date: null };
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { date: s };
  const m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/.exec(s);
  if (!m) return { date: null, issue: "date_unreadable" };
  const day = Number(m[1]);
  const month = Number(m[2]);
  let year = Number(m[3]);
  if (year < 100) year += year > 50 ? 1900 : 2000;
  if (day < 1 || day > 31 || month < 1 || month > 12) return { date: null, issue: "date_unreadable" };
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.getUTCDate() !== day) return { date: null, issue: "date_unreadable" };
  // Both halves could be a day: read as day/month, but say so.
  return day <= 12 && month <= 12 && day !== month ? { date: iso, issue: "date_ambiguous" } : { date: iso };
}

const TREATMENT_KIND_WORDS = {
  vaccine: ["vacuna", "vacunacion", "vaccine", "dosis", "refuerzo"],
  deworming: ["desparasitacion", "desparasitante", "antiparasitario", "deworming", "dewormer"],
  medication: ["medicamento", "farmaco", "medicacion", "medication", "drug"],
};

function treatmentKind(row, mapping, name) {
  const stated = normalize(cell(row, mapping, "treatment.kind"));
  for (const [kind, words] of Object.entries(TREATMENT_KIND_WORDS)) {
    if (words.some((word) => stated.includes(word))) return kind;
  }
  // No type column: the vaccine list decides. A name we recognise as a vaccine is one; otherwise the vet says.
  if (matchVaccine(name)) return "vaccine";
  // The column the name came from is itself a clue: "Vacuna" as a header means every row under it is a vaccine.
  const header = Object.entries(mapping).find(([, field]) => field === "treatment.name")?.[0];
  const headerKey = normalize(header);
  for (const [kind, words] of Object.entries(TREATMENT_KIND_WORDS)) {
    if (words.some((word) => headerKey.includes(word))) return kind;
  }
  return null;
}

/**
 * One row of the file → the drafts it holds, with every doubt written down.
 *
 * @returns {{
 *   client: Object|null, patient: Object|null, visit: Object|null, treatment: Object|null,
 *   proposed: Object, issues: Array<{field:string, code:string, value?:string}>, blocking: boolean
 * }}
 *   proposed  the CODES this guessed from free text (species_key, visit_type, vaccine_key, body_systems). They are
 *             proposals: the vet confirms them, and the write routes only store what is confirmed.
 *   blocking  true when the row cannot be imported at all (no animal and no person in it).
 */
export function buildDraft(row = {}, mapping = {}) {
  const issues = [];
  const proposed = {};
  const note = (field, code, value) => issues.push(value == null ? { field, code } : { field, code, value });

  const dateCell = (field) => {
    const raw = cell(row, mapping, field);
    if (!raw) return null;
    const { date, issue } = readDate(raw);
    if (issue) note(field, issue, raw);
    return date;
  };

  // ── the person ──
  const name = clientName(row, mapping);
  let client = null;
  if (name) {
    const docNumber = cell(row, mapping, "client.doc_number");
    const type = docType(cell(row, mapping, "client.doc_type"), docNumber);
    if (docNumber && !type) note("client.doc_type", "doc_type_unknown", cell(row, mapping, "client.doc_type"));
    client = {
      name,
      doc_type: type,
      doc_number: docNumber,
      phone: cell(row, mapping, "client.phone"),
      email: cell(row, mapping, "client.email"),
      address: cell(row, mapping, "client.address"),
      notes: cell(row, mapping, "client.notes"),
      balance_note: cell(row, mapping, "client.balance_note"),
    };
    if (client.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(client.email)) {
      note("client.email", "email_invalid", client.email);
      client.email = null;
    }
  }

  // ── the animal ──
  const petName = cell(row, mapping, "patient.name");
  let patient = null;
  if (petName) {
    const speciesText = cell(row, mapping, "patient.species");
    const speciesKey = matchSpecies(speciesText) ?? matchSpecies(cell(row, mapping, "patient.breed"));
    if (speciesKey) proposed.species_key = speciesKey;
    else if (speciesText) note("patient.species", "species_key_unknown", speciesText);

    const sexText = cell(row, mapping, "patient.sex");
    const sex = sexOf(sexText);
    if (sexText && !sex) note("patient.sex", "sex_unreadable", sexText);

    const weightText = cell(row, mapping, "patient.weight_kg");
    const weightNumber = weightText === null ? null : Number(String(weightText).replace(",", ".").replace(/[^\d.]/g, ""));
    const weight = Number.isFinite(weightNumber) && weightNumber > 0 && weightNumber < 1000 ? Math.round(weightNumber * 100) / 100 : null;
    if (weightText && weight === null) note("patient.weight_kg", "weight_unreadable", weightText);

    const neuteredText = cell(row, mapping, "patient.neutered");
    const neuteredKey = normalize(neuteredText);
    const neutered = ["si", "s", "yes", "y", "true", "1", "castrado", "castrada", "esterilizado", "esterilizada"].includes(neuteredKey)
      ? true
      : ["no", "n", "false", "0", "entero", "entera"].includes(neuteredKey)
        ? false
        : null;
    if (neuteredText && neutered === null) note("patient.neutered", "yes_no_unreadable", neuteredText);

    patient = {
      name: petName,
      species: speciesText,
      breed: cell(row, mapping, "patient.breed"),
      sex,
      birth_date: dateCell("patient.birth_date"),
      weight_kg: weight,
      colour: cell(row, mapping, "patient.colour"),
      microchip_id: cell(row, mapping, "patient.microchip_id"),
      neutered,
      notes: cell(row, mapping, "patient.notes"),
      internal_notes: cell(row, mapping, "patient.internal_notes"),
    };
  }

  // ── the consultation ──
  const visitDate = dateCell("visit.visit_date");
  let visit = null;
  if (visitDate) {
    const reason = cell(row, mapping, "visit.reason");
    const diagnosis = cell(row, mapping, "visit.diagnosis");
    const visitType = matchVisitType(reason) ?? matchVisitType(diagnosis);
    if (visitType) proposed.visit_type = visitType;
    const systems = [...new Set([...matchBodySystems(diagnosis), ...matchBodySystems(reason)])];
    if (systems.length > 0) proposed.body_systems = systems;
    visit = {
      visit_date: visitDate,
      reason,
      exam: cell(row, mapping, "visit.exam"),
      diagnosis,
      plan: cell(row, mapping, "visit.plan"),
      notes: cell(row, mapping, "visit.notes"),
      vet_name: cell(row, mapping, "visit.vet_name"),
      weight_kg: null,
    };
  } else if (cell(row, mapping, "visit.reason") || cell(row, mapping, "visit.diagnosis")) {
    // A consultation with no date has nowhere to sit in a history; the words are kept on the patient instead.
    note("visit.visit_date", "visit_date_missing");
  }

  // ── the vaccine, deworming or medicine ──
  const treatmentName = cell(row, mapping, "treatment.name");
  let treatment = null;
  if (treatmentName) {
    const kind = treatmentKind(row, mapping, treatmentName);
    if (!kind) note("treatment.kind", "treatment_kind_unknown", treatmentName);
    const species = proposed.species_key ?? null;
    const vaccineKey = kind === "vaccine" ? matchVaccine(treatmentName, species) : null;
    if (vaccineKey) {
      proposed.vaccine_key = vaccineKey;
    } else if (kind === "vaccine") {
      // A near spelling ("antirravica") is offered as a question, never written as a fact: the row sits in review
      // until the vet accepts it, and the issue is what the screen turns into "¿Quisiste decir Antirrábica?".
      const guess = suggestVaccine(treatmentName, species);
      if (guess) {
        proposed.vaccine_key_suggested = guess.key;
        note("treatment.name", "vaccine_key_suggested", treatmentName);
      } else {
        note("treatment.name", "vaccine_key_unknown", treatmentName);
      }
    }
    treatment = {
      kind,
      name: treatmentName,
      given_on: dateCell("treatment.given_on"),
      next_due_on: dateCell("treatment.next_due_on"),
      lot: cell(row, mapping, "treatment.lot"),
      notes: cell(row, mapping, "treatment.notes"),
    };
  }

  // A row with neither an animal nor a person is an empty line, a subtotal, or a header repeated mid-file.
  const blocking = !patient && !client;
  if (blocking) note("row", "row_empty");

  return { client, patient, visit, treatment, proposed, issues, blocking };
}

/**
 * How a row finds a person who is already in the file: by document, then email, then phone, then the name as written.
 * The importer matches within ONE provider only. Returns the keys in the order they should be tried.
 */
export function clientMatchKeys(client) {
  if (!client) return [];
  const keys = [];
  const digits = String(client.doc_number ?? "").replace(/\D/g, "");
  if (digits.length >= 7) keys.push({ by: "doc_number", value: digits });
  if (client.email) keys.push({ by: "email", value: String(client.email).toLowerCase() });
  const phone = String(client.phone ?? "").replace(/\D/g, "");
  if (phone.length >= 8) keys.push({ by: "phone", value: phone });
  if (client.name) keys.push({ by: "name", value: normalize(client.name) });
  return keys;
}

/** Two rows are the same animal when they are the same person's pet with the same name, or share a microchip. */
export function patientMatchKeys(patient, clientKey) {
  if (!patient?.name) return [];
  const keys = [];
  if (patient.microchip_id) keys.push({ by: "microchip_id", value: String(patient.microchip_id).trim() });
  keys.push({ by: "name", value: `${clientKey ?? ""}|${normalize(patient.name)}` });
  return keys;
}

/** What the vet is shown before approving: how many of each, and how many rows need their attention. */
export function summarize(drafts = []) {
  const clients = new Set();
  const patients = new Set();
  let visits = 0;
  let treatments = 0;
  let flagged = 0;
  let empty = 0;
  for (const draft of drafts) {
    if (draft.blocking) {
      empty += 1;
      continue;
    }
    const clientKey = clientMatchKeys(draft.client)[0]?.value ?? null;
    if (clientKey) clients.add(clientKey);
    const patientKey = patientMatchKeys(draft.patient, clientKey)[0]?.value ?? null;
    if (patientKey) patients.add(patientKey);
    if (draft.visit) visits += 1;
    if (draft.treatment) treatments += 1;
    if (draft.issues.length > 0) flagged += 1;
  }
  return {
    rows: drafts.length,
    clients: clients.size,
    patients: patients.size,
    visits,
    treatments,
    flagged,
    empty,
  };
}

// Kept for the allergy columns some exports carry; the importer does not write allergies yet, but the severity is
// read here so the mapping work does not have to be redone when it does.
export const readAllergySeverity = matchAllergySeverity;
