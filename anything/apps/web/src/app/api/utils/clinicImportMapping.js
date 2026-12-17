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
  VACCINES,
  suggestVaccine,
  matchVisitType,
} from "@/lib/medical/taxonomy";
import { AMBIGUOUS, ImportIndex, evidence, pastDay, isNameOnly, normalize, whoIs } from "@/app/api/utils/clinicImportMatch";

export const IMPORT_LIMITS = Object.freeze({
  maxRows: 50000,
  maxColumns: 60,
  maxCellChars: 20000, // what the clinic file itself keeps of one text (clinicFile MAX_LONG)
});

/** The column a file of several sheets gets, saying which sheet each row came from. Never mapped to anything. */
export const SHEET_COLUMN = "Hoja";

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
  "client.external_ref",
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
  "patient.conditions",
  "patient.allergies",
  "patient.external_ref",
  "visit.visit_date",
  "visit.reason",
  "visit.diagnosis",
  "visit.plan",
  "visit.exam",
  "visit.vet_name",
  "visit.notes",
  "visit.internal_notes",
  "treatment.name",
  "treatment.kind",
  "treatment.given_on",
  "treatment.next_due_on",
  "treatment.lot",
  "treatment.notes",
  "treatment.internal_notes",
  "appointment.number",
  "appointment.date",
  "appointment.time",
  "appointment.duration",
  "appointment.service",
  "appointment.status",
  "appointment.vet_name",
  "appointment.notes",
  // One old-system list of everything that happened, with a column saying what each row is: "Fecha, Tipo, Detalle".
  "record.date",
  "record.type",
  "record.detail",
  "record.notes",
]);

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
  "client.external_ref": ["id cliente", "codigo cliente", "cod cliente", "nro cliente", "numero de cliente", "id propietario", "codigo propietario", "client id", "owner id"],
  "patient.name": ["mascota", "paciente", "nombre mascota", "nombre de la mascota", "nombre paciente", "animal", "pet", "pet name", "patient", "nombre", "name"],
  "patient.species": ["especie", "species", "tipo de animal", "tipo animal"],
  "patient.breed": ["raza", "breed"],
  "patient.sex": ["sexo", "sex", "genero", "gender"],
  "patient.birth_date": ["fecha de nacimiento", "fecha nacimiento", "nacimiento", "f nac", "fec nac", "fnac", "birth date", "dob", "date of birth", "edad"],
  "patient.weight_kg": ["peso", "peso kg", "weight", "kg"],
  "patient.colour": ["color", "pelaje", "colour", "coat"],
  "patient.microchip_id": ["microchip", "chip", "nro chip", "numero de chip", "chip number"],
  "patient.neutered": ["castrado", "castrada", "esterilizado", "esterilizada", "neutered", "spayed"],
  "patient.notes": ["observaciones mascota", "notas mascota", "pet notes", "observaciones", "notas", "obs", "comentarios", "notes"],
  "patient.internal_notes": ["observaciones internas", "notas internas", "internal notes", "uso interno"],
  "patient.conditions": ["condiciones", "condicion", "condiciones medicas", "condiciones cronicas", "enfermedades", "enfermedades cronicas", "patologias", "antecedentes", "conditions", "medical conditions"],
  "patient.allergies": ["alergias", "alergia", "alergias conocidas", "allergies"],
  "patient.external_ref": ["id paciente", "codigo paciente", "cod paciente", "nro paciente", "nro historia", "nro historia clinica", "historia clinica nro", "hc", "id mascota", "codigo mascota", "patient id", "pet id"],
  "visit.visit_date": ["fecha consulta", "fecha de consulta", "fecha atencion", "fecha de atencion", "visit date", "consultation date"],
  "visit.reason": ["motivo", "motivo de consulta", "motivo consulta", "reason", "visit reason"],
  "visit.diagnosis": ["diagnostico", "dx", "diagnosis"],
  "visit.plan": ["tratamiento indicado", "indicaciones", "plan", "treatment plan"],
  "visit.exam": ["examen", "examen fisico", "exploracion", "exam", "physical exam"],
  "visit.vet_name": ["veterinario", "vet", "profesional", "medico veterinario", "atendio", "veterinarian"],
  "visit.notes": ["observaciones consulta", "notas consulta", "visit notes", "observaciones", "notas", "obs", "comentarios", "notes"],
  "visit.internal_notes": ["notas internas consulta", "observaciones internas consulta"],
  "treatment.name": ["vacuna", "nombre vacuna", "producto", "tratamiento", "vaccine", "product", "medicamento", "farmaco", "desparasitante"],
  "treatment.kind": ["tipo tratamiento", "tipo de tratamiento", "tipo vacuna", "treatment type"],
  "treatment.given_on": ["fecha vacuna", "fecha de aplicacion", "fecha aplicacion", "aplicacion", "fecha dosis", "date given", "given on", "fecha"],
  "treatment.next_due_on": ["proxima", "proxima dosis", "proxima aplicacion", "vencimiento", "vence", "refuerzo", "next due", "due date", "expires"],
  "treatment.lot": ["lote", "partida", "serie", "lot", "batch"],
  "treatment.notes": ["observaciones vacuna", "notas vacuna", "treatment notes"],
  "treatment.internal_notes": ["notas internas vacuna", "observaciones internas vacuna"],
  "appointment.number": ["nro turno", "n turno", "no turno", "numero turno", "numero de turno", "id turno", "codigo turno", "nro reserva", "n reserva",
    "numero de reserva", "codigo de reserva", "id reserva", "appointment number", "appointment id", "booking number", "booking id"],
  "appointment.date": ["fecha turno", "fecha del turno", "fecha cita", "turno", "fecha y hora", "fecha hora", "appointment date", "appointment"],
  "appointment.time": ["hora", "hora turno", "hora del turno", "horario", "hora cita", "hora inicio", "time", "appointment time"],
  "appointment.duration": ["duracion", "duracion turno", "duracion min", "minutos", "duration"],
  "appointment.service": ["servicio", "servicio turno", "motivo turno", "motivo del turno", "prestacion", "service"],
  "appointment.status": ["estado", "estado turno", "estado del turno", "status", "appointment status"],
  "appointment.vet_name": ["profesional turno", "profesional del turno"],
  "appointment.notes": ["notas turno", "observaciones turno", "appointment notes"],
  "record.date": ["fecha registro", "fecha evento", "fecha movimiento"],
  "record.type": ["tipo", "tipo registro", "tipo de registro", "tipo de evento", "tipo atencion", "tipo de atencion"],
  "record.detail": ["detalle", "detalles", "descripcion", "concepto", "detail", "description"],
  "record.notes": ["notas registro", "observaciones registro"],
};

const KNOWN_HEADERS = new Set(Object.values(HEADERS).flat().map(normalize));
/** Whether a cell is a heading we know: how the parser finds the heading row under a title. */
export const isKnownHeader = (cell) => KNOWN_HEADERS.has(normalize(cell));

// "Observaciones" on its own: about what, it does not say.
const VAGUE_NOTES = /^(observaciones|observacion|notas|nota|obs|comentarios|comentario|notes)\b/;

// A heading that fits several fields is settled by its neighbours, when they leave no doubt: "Nombre" beside "Apellido"
// is a person's, beside "Especie" an animal's. What is still open after this goes to the vet.
function settleByNeighbours(mapping, ambiguous) {
  const has = (...fields) => Object.values(mapping).some((field) => fields.includes(field));
  const settle = (test, field) => {
    const at = ambiguous.findIndex(({ header }) => test(normalize(header)));
    if (at < 0 || has(field)) return;
    mapping[ambiguous[at].header] = field;
    ambiguous.splice(at, 1);
  };
  const rename = (from, to) => {
    const header = Object.keys(mapping).find((key) => mapping[key] === from);
    if (header && !has(to)) mapping[header] = to;
  };
  const isName = (key) => /^(nombre|name)$/.test(key);
  if (has("client.last_name")) settle(isName, "client.first_name");
  else if (has("patient.species", "patient.breed", "patient.external_ref") && !has("patient.name")) settle(isName, "patient.name");
  else if (has("patient.name") && !has("client.name")) settle(isName, "client.name");
  else if (has("client.doc_number", "client.phone", "client.email") && !has("client.name")) settle(isName, "client.name");

  // A bare "Fecha" and "Tratamiento" beside a reason or a diagnosis belong to the consultation.
  const consultation = has("visit.reason", "visit.diagnosis");
  const dose = has("treatment.next_due_on", "treatment.lot", "treatment.kind");
  if (consultation && !dose) {
    const bare = Object.keys(mapping).find((key) => mapping[key] === "treatment.name" && /^tratamiento/.test(normalize(key)));
    if (bare && !has("visit.plan")) mapping[bare] = "visit.plan";
    if (!has("treatment.name")) rename("treatment.given_on", "visit.visit_date");
  }

  // Loose remarks are kept, but for the clinic only: "cliente moroso" must never reach the owner. A vet who wants them
  // shared moves the column to the notes.
  const vague = (key) => VAGUE_NOTES.test(key);
  if (has("record.type")) settle(vague, "record.notes");
  else if (has("visit.visit_date")) settle(vague, "visit.internal_notes");
  else if (has("treatment.name")) settle(vague, "treatment.internal_notes");
  else if (has("appointment.date")) settle(vague, "appointment.notes");
  else if (has("patient.name")) settle(vague, "patient.internal_notes");
}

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
    if (!key || header === SHEET_COLUMN) {
      unmapped.push(header);
      continue;
    }
    const exact = [];
    let partial = [];
    let longest = 0;
    for (const [field, names] of Object.entries(HEADERS)) {
      if (names.some((name) => normalize(name) === key)) exact.push(field);
      const length = Math.max(0, ...names.map(normalize).filter((name) => key.includes(name)).map((name) => name.length));
      if (length > longest) [partial, longest] = [[], length];
      if (length > 0 && length === longest) partial.push(field);
    }
    // An exact header beats a loose one, and the loose one that says most beats the rest: "fecha" alone is a treatment
    // date, but "fecha consulta" is a visit's.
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

  // "Fecha, Tipo, Detalle": one list of everything. Its bare "Fecha" is the date of the row, whatever the row is.
  // "Tipo" or "Detalle" alone say nothing we could use, so the vet places them.
  const headerOf = (field) => Object.keys(mapping).find((header) => mapping[header] === field);
  const [type, detail] = [headerOf("record.type"), headerOf("record.detail")];
  if (type && detail) {
    const date = headerOf("treatment.given_on");
    if (date && !headerOf("record.date") && !headerOf("treatment.name")) mapping[date] = "record.date";
  } else {
    for (const header of [type, detail].filter(Boolean)) {
      ambiguous.push({ header, candidates: [mapping[header]] });
      mapping[header] = null;
    }
  }

  settleByNeighbours(mapping, ambiguous);
  return { mapping, ambiguous, unmapped };
}

/** Which kinds of record this mapping can actually fill. */
export function mappedShape(mapping = {}) {
  const fields = new Set(Object.values(mapping).filter(Boolean));
  const has = (prefix) => [...fields].some((f) => f.startsWith(`${prefix}.`));
  return {
    client: has("client"),
    patient: has("patient"),
    visit: fields.has("visit.visit_date") || fields.has("record.date"),
    treatment: fields.has("treatment.name") || fields.has("record.date"),
    appointment: fields.has("appointment.date") || fields.has("record.date"),
    // The one mapping that cannot work: nothing that says whose row it is.
    usable: ["patient.name", "client.name", "client.last_name", "patient.external_ref"].some((f) => fields.has(f)),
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
export function readDate(written) {
  // An .xlsx date cell arrives from the sheet reader as a SERIAL number (45432 = 2024-05-10), not as text. Excel's
  // epoch is 1899-12-30 (its 1900 leap-year bug is already baked into the serials). A bare year like 2024 is not a
  // date, so the window starts well above it.
  if (typeof written === "number" && Number.isFinite(written) && written >= 20000 && written < 80000) {
    const ms = Math.floor(written) * 86400000 + Date.UTC(1899, 11, 30);
    return { date: new Date(ms).toISOString().slice(0, 10) };
  }
  // "10/05/2024 14:30:00": the day is what a history keeps. An appointment reads the time on its own (readTime).
  const s = String(written ?? "").trim().replace(/[T ,]+\d{1,2}[:.]\d{2}([:.]\d{2})?(\.\d+)?\s*(hs?\.?|z|[ap]\.?\s?m\.?)?$/i, "");
  if (!s) return { date: null };
  const iso8601 = /^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})$/.exec(s); // 2020-05-06, 2020/05/06, 20200506
  if (iso8601) {
    // "2024-02-30" is shaped like a date and is not one. Unchecked, JS rolls it forward to 1 March and the clinic
    // file silently holds a day the vet never wrote.
    const [y, mo, d] = iso8601.slice(1).map(Number);
    const day = iso8601.slice(1).join("-");
    const probe = new Date(`${day}T00:00:00Z`);
    const real =
      !Number.isNaN(probe.getTime()) &&
      probe.getUTCFullYear() === y &&
      probe.getUTCMonth() + 1 === mo &&
      probe.getUTCDate() === d;
    return real && y > 1900 ? { date: day } : { date: null, issue: "date_unreadable" };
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
  // Both halves could be a day: read as day/month, but say so.
  return day <= 12 && month <= 12 && day !== month ? { date: iso, issue: "date_ambiguous" } : { date: iso };
}

/**
 * A time of day as a clinic writes it: 9, 9:30, 09.30hs, "9 y media", 3pm, an Excel fraction of a day, or the end of
 * "15/12/2026 09:30". Returns { time: "HH:MM" | null, issue }.
 */
export function readTime(written) {
  const out = (h, m) =>
    h >= 0 && h < 24 && m >= 0 && m < 60
      ? { time: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` }
      : { time: null, issue: "time_unreadable" };
  if (written === null || written === undefined || written === "") return { time: null };
  if (typeof written === "number" && !Number.isInteger(written)) {
    const minutes = Math.round((written % 1) * 1440) % 1440;
    return out(Math.floor(minutes / 60), minutes % 60);
  }
  const s = normalizeTime(written);
  if (!s) return { time: null };
  const m = /^(\d{1,2})(?:[:.](\d{2})(?:[:.]\d{2})?)?\s*(?:hs?|horas?)?\s*(y media|y cuarto)?\s*(am|pm)?$/.exec(s);
  if (!m) return { time: null, issue: "time_unreadable" };
  let hour = Number(m[1]);
  if (m[4] && hour > 12) return { time: null, issue: "time_unreadable" };
  if (m[4] === "pm" && hour < 12) hour += 12;
  if (m[4] === "am" && hour === 12) hour = 0;
  return out(hour, m[3] === "y media" ? 30 : m[3] === "y cuarto" ? 15 : Number(m[2] ?? 0));
}
const normalizeTime = (value) =>
  String(value).toLowerCase().replace(/([ap])\.?\s?m\.?$/, "$1m").replace(/\.$/, "").replace(/\s+/g, " ").trim();

// The time inside a date cell: "15/12/2026 09:30", or an Excel date with a fraction.
function timeInDate(written) {
  if (typeof written === "number") return Number.isInteger(written) ? null : readTime(written).time;
  const m = /\d[T ,]+(\d{1,2}[:.]\d{2}.*)$/.exec(String(written ?? "").trim());
  return m ? readTime(m[1]).time : null;
}

// A list of everything with no column for the time writes it in the words: "Turno 9:30 vacuna" is at 9:30, for a vaccine.
function timeInWords(detail) {
  const m = /^turno\s+(?:a las?\s+)?(\d{1,2}[:.]\d{2})\s*(?:hs?|horas?)?\b[\s.,:·-]*(.*)$/i.exec(detail ?? "");
  const time = m && readTime(m[1]).time;
  return time ? { time, detail: m[2] || null } : { time: null, detail };
}

const APPOINTMENT_STATUS_WORDS = {
  no_show: ["no asist", "no vino", "ausente", "no se present", "no show", "falto"],
  cancelled: ["cancel", "anulad", "suspend"],
  done: ["realizad", "atendid", "finaliz", "complet", "asisti", "cumplid", "cerrad", "done", "finished"],
  scheduled: ["confirm", "pendiente", "reserv", "agend", "program", "asignad", "activo", "scheduled", "booked", "pending"],
};

function appointmentStatus(written) {
  const key = normalize(written);
  return Object.keys(APPOINTMENT_STATUS_WORDS).find((status) => APPOINTMENT_STATUS_WORDS[status].some((w) => key.includes(w))) ?? null;
}

/** Still to come: it goes in the calendar. `now` is the clinic's own { date, time }. */
export function isUpcoming(appointment, now) {
  if (!appointment || !now || !["scheduled", null, undefined].includes(appointment.status)) return false;
  if (appointment.date !== now.date) return appointment.date > now.date;
  return appointment.time ? appointment.time > now.time : true;
}

// What a row of the "everything" list is. An unknown type is kept as a visit, with the type in its reason, and flagged.
const RECORD_TYPES = [
  ["appointment", ["turno", "cita", "reserva", "appointment"]],
  ["vaccine", ["vacun", "vaccin", "refuerzo"]],
  ["deworming", ["desparasit", "antiparasit", "deworm"]],
  ["medication", ["medicamento", "medicacion", "farmaco", "receta", "medication"]],
  ["visit", ["consulta", "control", "cirugia", "operacion", "atencion", "visita", "urgencia", "guardia", "internacion", "estudio",
    "analisis", "laboratorio", "radiografia", "ecografia", "castracion", "curacion", "peluqueria", "checkup", "visit", "surgery"]],
];

const NOTHING = new Set(["", "no", "ninguna", "ninguno", "nada", "sin", "no tiene", "no refiere", "no posee", "na", "n a", "none", "s d", "sd",
  "sin dueno", "rescate", "rescatado", "rescatada", "callejero", "callejera", "en transito", "sin propietario", "sin titular", "sin cliente", "desconocido", "desconocida", "x", "sin alergias", "sin condiciones", "sin antecedentes", "no conocidas", "ninguna conocida"]);

/** "Diabetes; insuficiencia renal" -> two names. "Ninguna" is nobody's allergy. */
export function listOf(text) {
  const seen = new Set();
  return String(text ?? "")
    .split(/[;,\n]+/)
    .map((item) => item.trim().slice(0, 200))
    .filter((item) => {
      const key = normalize(item);
      if (NOTHING.has(key) || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 30);
}

const TREATMENT_KIND_WORDS = {
  vaccine: ["vacun", "vaccin", "dosis", "refuerzo"],
  deworming: ["desparasit", "antiparasit", "deworm"],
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

const isPrivate = (text) => /^\W*(interno|interna|uso interno|nota interna|privado|privada|confidencial|internal|private)\b/i.test(text ?? "");

// "fallecido 01/2023", "Murió 07/2018": a fact about the patient, not an illness.
const DEATH = /\b(fallecid[oa]|fallecio|muri[oó]|muert[oa]|eutanasiad[oa]|deceased|died)(?![a-z])/i;

// The day is often only a month: its first day stands for it, and the words are kept beside it (deceased_note).
function deathDay(text, now) {
  const whole = /\d{1,2}[/.-]\d{1,2}[/.-]\d{4}/.exec(text);
  const day = whole && readDate(whole[0]).date;
  if (day) return day;
  const m = /\b(\d{1,2})[/.-](\d{4})\b/.exec(text) ?? /()\b(19\d{2}|20\d{2})\b/.exec(text);
  const month = Number(m?.[1] || 1);
  return m && month >= 1 && month <= 12 ? `${m[2]}-${String(month).padStart(2, "0")}-01` : now?.date ?? null;
}

// One mailbox per person: spaces and a full stop are typing, and a second address is kept as a note.
function emailsIn(written) {
  const parts = String(written ?? "").toLowerCase().split(/[;,/]|\s+[yo]\s+/).map((part) => part.replace(/\s+/g, "").replace(/^\.+|\.+$/g, ""));
  return parts.filter(Boolean);
}

const isSubtotal = (text) => /^(sub ?total|total|totales)\b/.test(normalize(text));

/** The headings printed again in the middle of a file, as a page break leaves them. */
function isRepeatedHeading(row, mapping) {
  let equal = 0;
  for (const header of Object.keys(mapping)) {
    if (row?.[header] && normalize(row[header]) === normalize(header.replace(/ \([^)]*\)$/, ""))) equal += 1;
  }
  return equal >= 2;
}

/**
 * One row of the file → the drafts it holds, with every doubt written down.
 *
 * @returns {{
 *   client: Object|null, patient: Object|null, visit: Object|null, treatment: Object|null, appointment: Object|null,
 *   proposed: Object, issues: Array<{field:string, code:string, value?:string}>, blocking: boolean
 * }}
 *   proposed  the CODES this guessed from free text (species_key, visit_type, vaccine_key, body_systems). They are
 *             proposals: the vet confirms them, and the write routes only store what is confirmed.
 *   blocking  true when the row cannot be imported at all (no animal and no person in it).
 */
export function buildDraft(row = {}, mapping = {}, now = null) {
  const issues = [];
  const proposed = {};
  const note = (field, code, value) => issues.push(value == null ? { field, code } : { field, code, value });

  // Every cell is read through `take`, which reports a value the length cap cut rather than storing a half sentence
  // as if the vet had written it. The uploaded file is kept forever, so the full text is never lost.
  const seen = new Map();
  const take = (field) => {
    if (seen.has(field)) return seen.get(field);
    let value = cell(row, mapping, field);
    if (value !== null && value.length >= IMPORT_LIMITS.maxCellChars) note(field, "text_cut", field);
    // "-" is an empty cell; "#¡¿$%&/()" is one that broke.
    if (value !== null && !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(value)) {
      if (value.length > 2) note(field, "text_unreadable", value);
      value = null;
    } else if (value?.includes("\uFFFD")) note(field, "text_damaged", value);
    seen.set(field, value);
    return value;
  };
  // Old systems keep private remarks in the box the owner may read: "INTERNO: debe 2 consultas".
  const notesOf = (field, privateField) => {
    const written = take(field);
    const kept = privateField ? take(privateField) : null;
    return isPrivate(written)
      ? { notes: null, internal_notes: [kept, written].filter(Boolean).join("\n") }
      : { notes: written, internal_notes: kept };
  };

  const dateCell = (field) => {
    // The RAW value, because an .xlsx date is a number and String()ing it first would hide that.
    const raw = rawCell(row, mapping, field);
    if (raw === null || raw === undefined || raw === "") return null;
    const { date, issue } = readDate(raw);
    if (issue) note(field, issue, raw);
    return date;
  };

  if (isRepeatedHeading(row, mapping) || isSubtotal(clientName(row, mapping)) || isSubtotal(cell(row, mapping, "patient.name"))) {
    note("row", "row_empty");
    return { client: null, patient: null, visit: null, treatment: null, appointment: null, proposed, issues, blocking: true };
  }

  // ── the person ──
  const written = clientName(row, mapping);
  // "Sin dueño", "S/D": a rescued animal has nobody, and nobody is not a client.
  const name = NOTHING.has(normalize(written)) ? null : written;
  let client = null;
  if (name) {
    const docNumber = take("client.doc_number");
    const type = docType(take("client.doc_type"), docNumber);
    if (docNumber && !type) note("client.doc_type", "doc_type_unknown", take("client.doc_type"));
    client = {
      name,
      doc_type: type,
      doc_number: docNumber,
      phone: NOTHING.has(normalize(take("client.phone"))) ? null : take("client.phone"),
      email: null,
      address: take("client.address"),
      notes: take("client.notes"),
      balance_note: take("client.balance_note"),
      external_ref: take("client.external_ref"),
    };
    const emailText = NOTHING.has(normalize(take("client.email"))) ? null : take("client.email");
    const emails = emailsIn(emailText).filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
    if (emailText && emails.length === 0) note("client.email", "email_invalid", emailText);
    client.email = emails[0] ?? null;
    if (emails.length > 1) {
      client.notes = [client.notes, emails.slice(1).join(", ")].filter(Boolean).join("\n");
      note("client.email", "two_emails", emailText);
    }
    // A row with a name and nothing else is the one case where rows of one file are joined on the name alone
    // (see ImportIndex). Two different Lunas in the same export then become one person, with both animals under
    // her. That may well be right — the clinic exported them together — but the vet has to be the one who decides,
    // so the row says so instead of being joined in silence.
    if (isNameOnly(client)) note("client.name", "client_name_only", client.name);
  } else if (take("client.external_ref")) {
    client = { name: null, external_ref: take("client.external_ref") };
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
    const weightNumber = weightText === null ? null : Number(String(weightText).replace(",", ".").replace(/[^\d.-]/g, ""));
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

    const conditions = listOf(take("patient.conditions"));
    // "ERC estadio 3 - fallecido 08/2024" is both.
    const deathNote = [...conditions, take("patient.notes")].find((text) => DEATH.test(text ?? "")) ?? null;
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
      ...notesOf("patient.notes", "patient.internal_notes"),
      external_ref: take("patient.external_ref"),
      deceased_on: deathNote && deathDay(deathNote, now),
      deceased_note: deathNote?.slice(0, 200) ?? null,
      // The file has a place for the owner and leaves it empty: a rescued animal, and a later row may be about it too.
      no_owner: !client && Object.values(mapping).some((field) => ["client.name", "client.last_name"].includes(field)),
      conditions: conditions
        .map((item) => item.replace(new RegExp(`[\\s,(-]*${DEATH.source}.*$`, "i"), "").trim())
        .filter(Boolean),
      allergies: listOf(take("patient.allergies")),
    };
    if (patient.birth_date && now && patient.birth_date > now.date) {
      note("patient.birth_date", "date_in_future", patient.birth_date);
      patient.birth_date = null;
    }
  } else if (take("patient.external_ref")) {
    patient = { name: null, external_ref: take("patient.external_ref") };
  }

  // ── a row of the "everything" list: what it is decides where it goes ──
  let record = null;
  if (rawCell(row, mapping, "record.date") || take("record.type") || take("record.detail")) {
    const typeText = take("record.type");
    const typeKey = normalize(typeText);
    const type = RECORD_TYPES.find(([, list]) => list.some((word) => typeKey.includes(word)))?.[0] ?? null;
    const date = dateCell("record.date");
    const detail = take("record.detail");
    const recordNotes = take("record.notes"); // loose remarks: the clinic's own
    if (!date && (type || detail)) note("record.date", "visit_date_missing");
    else if (date && !type) note("record.type", "record_type_unknown", typeText);
    if (date) record = { type: type ?? "visit", known: Boolean(type), typeText, date, detail, notes: recordNotes };
    // A "Control" three weeks from now has not happened: it is a booking.
    if (record && now && date > now.date) record.type = "appointment";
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
      ...notesOf("visit.notes", "visit.internal_notes"),
      vet_name: take("visit.vet_name"),
      weight_kg: null,
    };
    if (now && visitDate > now.date) note("visit.visit_date", "date_in_future", visitDate);
  } else if (record?.type === "visit") {
    // "Cirugía" says why they came; "Consulta" does not.
    const type = normalize(record.typeText) === "consulta" ? null : record.typeText;
    const reason = [type, record.detail].filter(Boolean).join(": ") || null;
    const visitType = matchVisitType(record.typeText) ?? matchVisitType(record.detail);
    if (visitType) proposed.visit_type = visitType;
    const systems = matchBodySystems(record.detail);
    if (systems.length > 0) proposed.body_systems = systems;
    visit = {
      visit_date: record.date,
      reason,
      exam: take("visit.exam"),
      diagnosis: take("visit.diagnosis"),
      plan: take("visit.plan"),
      notes: take("visit.notes"),
      internal_notes: record.notes,
      vet_name: take("visit.vet_name"),
      weight_kg: null,
    };
  } else if ((take("visit.reason") || take("visit.diagnosis")) && !rawCell(row, mapping, "appointment.date")) {
    note("visit.visit_date", "visit_date_missing");
  }
  const visitWords = visit && !patient?.allergies?.length && [visit.reason, visit.exam, visit.diagnosis, visit.plan, visit.notes];
  if (visitWords && visitWords.some((text) => /alergia\b/.test(normalize(text)))) note("patient.allergies", "allergy_in_notes");

  // ── the vaccine, deworming or medicine ──
  const isDose = ["vaccine", "deworming", "medication"].includes(record?.type);
  const treatmentName = take("treatment.name") ?? (isDose ? record.detail ?? record.typeText : null);
  let treatment = null;
  if (treatmentName) {
    const kind = isDose ? record.type : treatmentKind(row, mapping, treatmentName);
    if (!kind) note("treatment.kind", "treatment_kind_unknown", treatmentName);
    const species = proposed.species_key ?? null;
    const vaccineKey = kind === "vaccine" ? matchVaccine(treatmentName, species) : null;
    if (vaccineKey) {
      proposed.vaccine_key = vaccineKey;
    } else if (kind === "vaccine" && (!species || VACCINES.some((v) => v.species.includes(species)))) {
      // (A rabbit's vaccine has no code to choose, so there is nothing to ask.)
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
      given_on: dateCell("treatment.given_on") ?? (isDose ? record.date : null),
      next_due_on: dateCell("treatment.next_due_on"),
      lot: take("treatment.lot"),
      ...notesOf("treatment.notes", "treatment.internal_notes"),
    };
    if (isDose && record.notes) treatment.internal_notes = [treatment.internal_notes, record.notes].filter(Boolean).join("\n");
    if (treatment.next_due_on && treatment.given_on && treatment.next_due_on < treatment.given_on) {
      note("treatment.next_due_on", "next_due_before_given", treatment.next_due_on);
      treatment.next_due_on = null;
    }
    const given = treatment.given_on;
    if (given && now && given > now.date) note("treatment.given_on", "date_in_future", given);
    if (given && patient?.birth_date && given < patient.birth_date) note("treatment.given_on", "before_birth", given);
  }

  // ── the appointment, past or still to come ──
  const rawDate = rawCell(row, mapping, "appointment.date") ?? (record?.type === "appointment" ? rawCell(row, mapping, "record.date") : null);
  const appointmentDate = record?.type === "appointment" ? record.date : dateCell("appointment.date");
  let appointment = null;
  if (appointmentDate) {
    const { time, issue } = readTime(rawCell(row, mapping, "appointment.time"));
    if (issue) note("appointment.time", issue, take("appointment.time"));
    const statusText = take("appointment.status");
    const status = appointmentStatus(statusText);
    if (statusText && !status) note("appointment.status", "appointment_status_unknown", statusText);
    const minutes = Number(/\d+/.exec(take("appointment.duration") ?? "")?.[0]);
    const type = normalize(record?.typeText) === "turno" ? null : record?.typeText;
    const written = time ?? timeInDate(rawDate);
    const words = written || issue ? { time: written, detail: record?.detail } : timeInWords(record?.detail);
    appointment = {
      number: take("appointment.number")?.slice(0, 60) ?? null,
      date: appointmentDate,
      time: words.time,
      minutes: minutes >= 5 && minutes <= 720 ? minutes : null,
      service: take("appointment.service") ?? ([type, words.detail].filter(Boolean).join(": ") || (visit ? null : take("visit.reason"))),
      status,
      vet_name: take("appointment.vet_name") ?? (visit ? null : take("visit.vet_name")),
      notes: take("appointment.notes") ?? record?.notes ?? null,
    };
    if (isUpcoming(appointment, now) && !appointment.time) note("appointment.time", "appointment_time_missing");
  } else if (take("appointment.time") || take("appointment.status")) {
    note("appointment.date", "appointment_date_missing");
  }

  // A consultation or an appointment with no readable date ("marzo 2019") has nowhere to sit in a history. Its words
  // stay on the patient, for the clinic, instead of being lost.
  const undated = issues.find((issue) => ["visit_date_missing", "appointment_date_missing"].includes(issue.code));
  if (undated && patient?.name) {
    const at = ["visit.visit_date", "record.date", "appointment.date"].map((field) => rawCell(row, mapping, field)).find(Boolean);
    const words = ["record.type", "record.detail", "record.notes", "visit.reason", "visit.exam", "visit.diagnosis", "visit.plan",
      "visit.notes", "appointment.service", "appointment.notes"].map(take).filter(Boolean);
    if (words.length > 0) {
      patient.internal_notes = [patient.internal_notes, `[${at ?? "?"}] ${words.join(" · ")}`].filter(Boolean).join("\n");
    }
  }

  // A row with neither an animal nor a person is an empty line.
  const blocking = !patient && !client;
  if (blocking) note("row", "row_empty");

  return { client, patient, visit, treatment, appointment, proposed, issues, blocking };
}

const US_DATE = /^(\s*)(\d{1,2})([/.-])(\d{1,2})([/.-]\d{4})/;

/**
 * Every row of a file. A date like 03/04/2019 could be read two ways on its own, but the file answers for it: another
 * row of the same column saying 25/04/2019 makes the whole column day first, and nobody has to be asked.
 */
function draftReader(rows, mapping, now) {
  const order = new Map();
  for (const [header, field] of Object.entries(mapping)) {
    if (!field) continue;
    const seen = { day: 0, month: 0 };
    for (const row of rows) {
      const m = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}/.exec(row?.[header] ?? "");
      if (m && Number(m[1]) > 12) seen.day += 1;
      if (m && Number(m[2]) > 12) seen.month += 1;
    }
    order.set(field, seen);
  }
  // A system set to US dates writes 12/25/2026. Three such days and not one the other way round is a habit; one alone
  // is a typing mistake, and turning a whole column around for it would change every date in silence.
  const monthFirst = (field) => order.get(field)?.day === 0 && order.get(field).month >= 3;
  const turned = Object.keys(mapping).filter((header) => monthFirst(mapping[header]));
  const dayFirst = (row) =>
    turned.reduce(
      (copy, header) => ({
        ...copy,
        [header]: typeof copy[header] === "string" ? copy[header].replace(US_DATE, "$1$4$3$2$5") : copy[header],
      }),
      row,
    );
  const settled = (issue) =>
    issue.code === "date_ambiguous" &&
    (monthFirst(issue.field) || (order.get(issue.field)?.day > 0 && order.get(issue.field).month === 0)) &&
    /\d{4}/.test(String(issue.value));
  return (row) => {
    const draft = buildDraft(dayFirst(row ?? {}), mapping, now);
    return { ...draft, issues: draft.issues.filter((issue) => !settled(issue)) };
  };
}

export const buildDrafts = (rows = [], mapping = {}, now = null) => rows.map(draftReader(rows, mapping, now));

/** The same, letting other requests through: 50,000 rows take three seconds, and this server answers everybody. */
export async function buildDraftsInTurns(rows, mapping, now) {
  const read = draftReader(rows, mapping, now);
  const drafts = [];
  for (let from = 0; from < rows.length; from += 500) {
    for (const row of rows.slice(from, from + 500)) drafts.push(read(row));
    await new Promise(setImmediate);
  }
  return drafts;
}

/** What is stored of a draft in clinic_import_rows.parsed, for the commit to write later. */
export const storedDraft = ({ client, patient, visit, treatment, appointment }) =>
  JSON.stringify({ client, patient, visit, treatment, appointment });

/** What the vet is shown before approving: how many of each, and how many rows need their attention. */
export function summarize(drafts = [], now = null) {
  // The SAME matcher the commit uses, so the preview promises the number of people it will really write.
  const index = new ImportIndex();
  const total = { clients: 0, patients: 0, visits: 0, treatments: 0, upcoming: 0, past: 0, alerts: 0, flagged: 0, empty: 0 };
  const issues = {}; // code -> how many rows have it, so the vet reads what is doubtful and not only how much
  for (const draft of [...drafts].sort((a, b) => evidence(b.client) - evidence(a.client))) {
    for (const code of new Set(draft.issues.map((issue) => issue.code))) issues[code] = (issues[code] ?? 0) + 1;
    if (draft.blocking) {
      total.empty += 1;
      continue;
    }
    const patient = draft.patient && { ...draft.patient, species_key: draft.proposed.species_key };
    const who = whoIs(index, draft.client, patient, pastDay(draft, now));
    let clientId = who.client === AMBIGUOUS ? null : who.client;
    if (who.client === null && draft.client?.name) {
      total.clients += 1;
      clientId = total.clients;
      index.addClient(clientId, draft.client);
    }
    if (who.client !== null && who.client !== AMBIGUOUS) index.learnClient(clientId, draft.client);
    if (patient?.name && who.client !== AMBIGUOUS && who.patient === null) {
      total.patients += 1;
      index.addPatient(total.patients, clientId, patient);
    }
    if (draft.visit) total.visits += 1;
    if (draft.treatment) total.treatments += 1;
    if (draft.appointment) total[isUpcoming(draft.appointment, now) ? "upcoming" : "past"] += 1;
    total.alerts += (draft.patient?.conditions?.length ?? 0) + (draft.patient?.allergies?.length ?? 0);
    if (draft.issues.length > 0) total.flagged += 1;
  }
  return { rows: drafts.length, ...total, issues };
}

// Kept for the allergy columns some exports carry; the importer does not write allergies yet, but the severity is
// read here so the mapping work does not have to be redone when it does.
export const readAllergySeverity = matchAllergySeverity;
