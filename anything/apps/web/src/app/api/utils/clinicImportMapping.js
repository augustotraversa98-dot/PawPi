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

/** The cell exactly as the parser gave it, number or boolean included. Only a date reader needs this. */
const rawCell = (row, mapping, field) => {
  for (const [header, mapped] of Object.entries(mapping)) {
    if (mapped === field) return row?.[header] ?? null;
  }
  return null;
};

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
export function readDate(written, dayFirst = null) {
  // An .xlsx date cell arrives from the sheet reader as a SERIAL number (45432 = 2024-05-10), not as text. Excel's
  // epoch is 1899-12-30 (its 1900 leap-year bug is already baked into the serials). A bare year like 2024 is not a
  // date, so the window starts well above it.
  if (typeof written === "number" && Number.isFinite(written) && written >= 20000 && written < 80000) {
    const ms = Math.floor(written) * 86400000 + Date.UTC(1899, 11, 30);
    return { date: new Date(ms).toISOString().slice(0, 10) };
  }
  const s = String(written ?? "").trim();
  if (!s) return { date: null };
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    // "2024-02-30" is shaped like a date and is not one. Unchecked, JS rolls it forward to 1 March and the clinic
    // file silently holds a day the vet never wrote.
    const [y, mo, d] = s.split("-").map(Number);
    const probe = new Date(`${s}T00:00:00Z`);
    const real =
      !Number.isNaN(probe.getTime()) &&
      probe.getUTCFullYear() === y &&
      probe.getUTCMonth() + 1 === mo &&
      probe.getUTCDate() === d;
    return real ? { date: s } : { date: null, issue: "date_unreadable" };
  }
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
  // Both halves could be a day. If the FILE has already told us its order (see inferDateOrder), use it and say
  // nothing: flagging 3,453 rows of a 4,900-row export, all written the same way, is noise a vet cannot work through.
  if (day > 12 || month > 12 || day === month) return { date: iso };
  if (dayFirst === true) return { date: iso };
  if (dayFirst === false) {
    const swapped = `${year}-${String(day).padStart(2, "0")}-${String(month).padStart(2, "0")}`;
    const probe = new Date(`${swapped}T00:00:00Z`);
    return Number.isNaN(probe.getTime()) || probe.getUTCDate() !== month
      ? { date: null, issue: "date_unreadable" }
      : { date: swapped };
  }
  return { date: iso, issue: "date_ambiguous" };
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
const DATE_FIELDS = Object.freeze([
  "patient.birth_date",
  "visit.visit_date",
  "treatment.given_on",
  "treatment.next_due_on",
]);

/**
 * Which way round THIS file writes a date: true for day first, false for month first, null when it never says.
 *
 * One system wrote the file, so one order runs through all of it. A single value with a number above 12 in one
 * position settles it for every other row, which is what turns thousands of "is this March or April?" flags into
 * none. If the file contradicts itself we stay with null and keep flagging, because then it really is a question.
 */
export function inferDateOrder(rows = [], mapping = {}) {
  let dayFirst = null;
  for (const row of rows) {
    for (const field of DATE_FIELDS) {
      const value = rawCell(row, mapping, field);
      if (typeof value === "number") continue;
      const m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/.exec(String(value ?? "").trim());
      if (!m) continue;
      const first = Number(m[1]);
      const second = Number(m[2]);
      if (first > 12 && second <= 12) {
        if (dayFirst === false) return null; // the file disagrees with itself
        dayFirst = true;
      } else if (second > 12 && first <= 12) {
        if (dayFirst === true) return null;
        dayFirst = false;
      }
    }
  }
  return dayFirst;
}

export function buildDraft(row = {}, mapping = {}, { dayFirst = null } = {}) {
  const issues = [];
  const proposed = {};
  const note = (field, code, value) => issues.push(value == null ? { field, code } : { field, code, value });

  // Every cell is read through `take`, which reports a value the length cap cut rather than storing a half sentence
  // as if the vet had written it. The uploaded file is kept forever, so the full text is never lost.
  const take = (field) => {
    const value = cell(row, mapping, field);
    if (typeof value === "string" && value.length >= IMPORT_LIMITS.maxCellChars) note(field, "text_cut", field);
    return value;
  };

  const dateCell = (field) => {
    // The RAW value, because an .xlsx date is a number and String()ing it first would hide that.
    const raw = rawCell(row, mapping, field);
    if (raw === null || raw === undefined || raw === "") return null;
    const { date, issue } = readDate(raw, dayFirst);
    if (issue) note(field, issue, raw);
    return date;
  };

  // ── the person ──
  const name = clientName(row, mapping);
  let client = null;
  if (name) {
    const docNumber = take("client.doc_number");
    const type = docType(take("client.doc_type"), docNumber);
    if (docNumber && !type) note("client.doc_type", "doc_type_unknown", take("client.doc_type"));
    client = {
      name,
      doc_type: type,
      doc_number: docNumber,
      phone: take("client.phone"),
      email: take("client.email"),
      address: take("client.address"),
      notes: take("client.notes"),
      balance_note: take("client.balance_note"),
    };
    if (client.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(client.email)) {
      note("client.email", "email_invalid", client.email);
      client.email = null;
    }
    // A row with a name and nothing else is the one case where rows of one file are joined on the name alone
    // (see fileGroupKey). Two different Lunas in the same export then become one person, with both animals under
    // her. That may well be right — the clinic exported them together — but the vet has to be the one who decides,
    // so the row says so instead of being joined in silence.
    if (fileGroupKey(client)?.startsWith("name:")) {
      note("client.name", "client_name_only", client.name);
    }
  }

  // ── the animal ──
  const petName = take("patient.name");
  let patient = null;
  if (petName) {
    const speciesText = take("patient.species");
    const speciesKey = matchSpecies(speciesText) ?? matchSpecies(take("patient.breed"));
    if (speciesKey) proposed.species_key = speciesKey;
    else if (speciesText) note("patient.species", "species_key_unknown", speciesText);

    const sexText = take("patient.sex");
    const sex = sexOf(sexText);
    if (sexText && !sex) note("patient.sex", "sex_unreadable", sexText);

    const weightText = take("patient.weight_kg");
    const weightNumber = weightText === null ? null : Number(String(weightText).replace(",", ".").replace(/[^\d.]/g, ""));
    const weight = Number.isFinite(weightNumber) && weightNumber > 0 && weightNumber < 1000 ? Math.round(weightNumber * 100) / 100 : null;
    if (weightText && weight === null) note("patient.weight_kg", "weight_unreadable", weightText);

    const neuteredText = take("patient.neutered");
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
      breed: take("patient.breed"),
      sex,
      birth_date: dateCell("patient.birth_date"),
      weight_kg: weight,
      colour: take("patient.colour"),
      microchip_id: take("patient.microchip_id"),
      neutered,
      notes: take("patient.notes"),
      internal_notes: take("patient.internal_notes"),
    };
  }

  // ── the consultation ──
  const visitDate = dateCell("visit.visit_date");
  let visit = null;
  if (visitDate) {
    const reason = take("visit.reason");
    const diagnosis = take("visit.diagnosis");
    const visitType = matchVisitType(reason) ?? matchVisitType(diagnosis);
    if (visitType) proposed.visit_type = visitType;
    const systems = [...new Set([...matchBodySystems(diagnosis), ...matchBodySystems(reason)])];
    if (systems.length > 0) proposed.body_systems = systems;
    visit = {
      visit_date: visitDate,
      reason,
      exam: take("visit.exam"),
      diagnosis,
      plan: take("visit.plan"),
      notes: take("visit.notes"),
      vet_name: take("visit.vet_name"),
      weight_kg: null,
    };
  } else if (take("visit.reason") || take("visit.diagnosis")) {
    // A consultation with no date has nowhere to sit in a history; the words are kept on the patient instead.
    note("visit.visit_date", "visit_date_missing");
  }

  // ── the vaccine, deworming or medicine ──
  const treatmentName = take("treatment.name");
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
      lot: take("treatment.lot"),
      notes: take("treatment.notes"),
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
  // A mailbox is shared too — a couple answer one address and are still two people, each with their own animals —
  // so an e-mail matches only when the name agrees, exactly as a phone does.
  if (client.email && client.name) {
    keys.push({ by: "email_name", value: String(client.email).toLowerCase(), name: normalize(client.name) });
  }
  // A phone is shared by a household, and a name is shared by strangers: NEITHER identifies a person on its own.
  // Two different people called María González, and two owners on one family mobile, were merged into one client
  // with both animals' histories. A phone only matches when the name agrees as well, and a name alone never
  // matches an existing row at all — see fileGroupKey for what a name may still do inside ONE file.
  const phone = String(client.phone ?? "").replace(/\D/g, "");
  if (phone.length >= 8 && client.name) {
    keys.push({ by: "phone_name", value: phone, name: normalize(client.name) });
  }
  return keys;
}

/**
 * How rows of ONE file are grouped onto the same person while that file is being committed.
 *
 * This is NOT a database match. Inside a single export, 40 rows reading "María González / 30111222" are that one
 * person, and 40 rows reading just "María González" are almost certainly one person too — the clinic exported them
 * together. Across the whole clinic file that reasoning does not hold, which is why `clientMatchKeys` refuses a bare
 * name. Null when the row names nobody.
 */
export function fileGroupKey(client) {
  if (!client?.name) return null;
  const digits = String(client.doc_number ?? "").replace(/\D/g, "");
  if (digits.length >= 7) return `doc:${digits}`;
  if (client.email) return `email:${String(client.email).toLowerCase()}`;
  const phone = String(client.phone ?? "").replace(/\D/g, "");
  if (phone.length >= 8) return `phone:${phone}|${normalize(client.name)}`;
  return `name:${normalize(client.name)}`;
}

/** What a row says about who its person is. A document identifies them; a name, an e-mail or a phone does not. */
function clientIdentity(client) {
  if (!client?.name) return null;
  const doc = String(client.doc_number ?? "").replace(/\D/g, "");
  const phone = String(client.phone ?? "").replace(/\D/g, "");
  return {
    doc: doc.length >= 7 ? doc : null,
    email: client.email ? String(client.email).toLowerCase() : null,
    phone: phone.length >= 8 ? phone : null,
    name: normalize(client.name),
  };
}

/**
 * Which rows of ONE file are the same person — read across the WHOLE file, not row by row.
 *
 * `fileGroupKey` answers one row at a time, so it has to pick ONE identifier, and the same person splits in two the
 * moment their clinic wrote the document on some rows and only the e-mail on others. A real 4,900-row export came
 * out as 437 people where there were 241.
 *
 * So the file is read as a graph: rows join when they share a document, or an e-mail AND the name, or a phone AND
 * the name, or (identifying nothing else) just the name. Two rows are NEVER joined across different documents, which
 * is what keeps two people of the same name apart. A shared e-mail alone never joins either: a couple share one
 * mailbox and are still two people, each with their own animals.
 *
 * Returns one key per row, in the rows' own order, null where the row names nobody.
 */
export function groupClients(clients = []) {
  const ids = clients.map(clientIdentity);
  const parent = ids.map((_, i) => i);
  const find = (i) => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    while (parent[i] !== root) [i, parent[i]] = [parent[i], root];
    return root;
  };
  // What each set knows, so a join that would contradict itself is refused.
  const attrs = ids.map((id) => ({
    doc: new Set(id?.doc ? [id.doc] : []),
    email: new Set(id?.email ? [id.email] : []),
    phone: new Set(id?.phone ? [id.phone] : []),
  }));
  const conflicts = (a, b, field) => a[field].size > 0 && b[field].size > 0 && ![...a[field]].some((v) => b[field].has(v));
  /** `strict` also refuses a join between sets whose e-mail or phone disagrees — used for the name-only pass. */
  const union = (a, b, strict = false) => {
    const [ra, rb] = [find(a), find(b)];
    if (ra === rb) return;
    // Two documents are two people, whatever else the rows share. This is what keeps namesakes apart.
    if (conflicts(attrs[ra], attrs[rb], "doc")) return;
    if (strict && (conflicts(attrs[ra], attrs[rb], "email") || conflicts(attrs[ra], attrs[rb], "phone"))) return;
    parent[rb] = ra;
    for (const field of ["doc", "email", "phone"]) for (const v of attrs[rb][field]) attrs[ra][field].add(v);
  };

  // Strongest first, so a weaker join can no longer pull two documents together.
  for (const by of ["doc", "email_name", "phone_name", "name"]) {
    const seen = new Map();
    ids.forEach((id, i) => {
      if (!id) return;
      let key = null;
      if (by === "doc" && id.doc) key = id.doc;
      else if (by === "email_name" && id.email) key = `${id.email}|${id.name}`;
      else if (by === "phone_name" && id.phone) key = `${id.phone}|${id.name}`;
      else if (by === "name") key = id.name;
      if (key === null) return;
      if (seen.has(key)) union(seen.get(key), i, by === "name");
      else seen.set(key, i);
    });
  }

  // One key per set, named after the strongest thing anyone in it knows, so the commit and the preview agree and a
  // later batch of the same import finds the person the first batch created.
  const keyByRoot = new Map();
  const rank = (k) => (k?.startsWith("doc:") ? 3 : k?.startsWith("email:") ? 2 : k?.startsWith("phone:") ? 1 : 0);
  ids.forEach((id, i) => {
    if (!id) return;
    const root = find(i);
    const candidate = id.doc
      ? `doc:${id.doc}`
      : id.email
        ? `email:${id.email}|${id.name}`
        : id.phone
          ? `phone:${id.phone}|${id.name}`
          : `name:${id.name}`;
    const current = keyByRoot.get(root);
    if (!current || rank(candidate) > rank(current)) keyByRoot.set(root, candidate);
  });
  return ids.map((id, i) => (id ? keyByRoot.get(find(i)) ?? null : null));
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
  const issues = {}; // code -> how many rows have it, so the vet reads what is doubtful and not only how much
  // The SAME keys the commit groups by, read across the whole file, so the preview promises the number of people the
  // commit will really write.
  const keys = groupClients(drafts.map((draft) => draft.client));
  drafts.forEach((draft, index) => {
    for (const code of new Set(draft.issues.map((issue) => issue.code))) issues[code] = (issues[code] ?? 0) + 1;
    if (draft.blocking) {
      empty += 1;
      return;
    }
    const clientKey = keys[index];
    if (clientKey) clients.add(clientKey);
    const patientKey = patientMatchKeys(draft.patient, clientKey)[0]?.value ?? null;
    if (patientKey) patients.add(patientKey);
    if (draft.visit) visits += 1;
    if (draft.treatment) treatments += 1;
    if (draft.issues.length > 0) flagged += 1;
  });
  return {
    rows: drafts.length,
    clients: clients.size,
    patients: patients.size,
    visits,
    treatments,
    flagged,
    empty,
    issues,
  };
}

// Kept for the allergy columns some exports carry; the importer does not write allergies yet, but the severity is
// read here so the mapping work does not have to be redone when it does.
export const readAllergySeverity = matchAllergySeverity;
