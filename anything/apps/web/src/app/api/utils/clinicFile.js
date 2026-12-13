// The clinic file (migration 0210): clients, patients, visits and treatments that belong to the BUSINESS, for a vet
// who is switching from another system and whose clients do not have PawPi accounts yet.
//
// Pure helpers only — validation, normalising and the shape every route returns. No database, no auth, so they are
// unit-tested on their own (clinicFile.test.js). Writing SQL stays in the routes.
//
// A patient's `pet_id` is empty until the owner joins PawPi and claims it; nothing here sets it (that arrives with
// the invite + claim work). `internal_notes` is the clinic's own: it is returned to staff, and the claim flow will
// leave it behind unless the vet chooses otherwise (Tats, 2026-12-13).

export const DOC_TYPES = ["dni", "cuit", "passport"];
export const SEXES = ["male", "female", "unknown"];
export const TREATMENT_KINDS = ["vaccine", "deworming", "medication", "other"];

const MAX_SHORT = 120;
const MAX_LONG = 4000;

/** Trimmed text, or null for anything empty. Long values are cut rather than refused: an import should not fail on
 *  one chatty note. */
export function text(value, max = MAX_SHORT) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s) return null;
  return s.slice(0, max);
}

/** A YYYY-MM-DD date, or null. Rejects anything the database would reject, so a bad cell never 500s a whole import. */
export function date(value) {
  const s = text(value, 10);
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const parsed = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.getUTCDate() !== d || parsed.getUTCMonth() + 1 !== m) return null;
  return s;
}

/** Weight in kilos: a positive number under 1000, at two decimals. Null for anything else. */
export function weight(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(String(value).replace(",", "."));
  if (!Number.isFinite(n) || n <= 0 || n >= 1000) return null;
  return Math.round(n * 100) / 100;
}

export function oneOf(value, allowed) {
  const s = text(value, 20)?.toLowerCase() ?? null;
  return s && allowed.includes(s) ? s : null;
}

/** true / false, or null when the clinic simply does not know (which is different from "no"). */
export function tristate(value) {
  if (value === true || value === false) return value;
  if (value === null || value === undefined || value === "") return null;
  const s = String(value).trim().toLowerCase();
  if (["true", "si", "sí", "yes", "1"].includes(s)) return true;
  if (["false", "no", "0"].includes(s)) return false;
  return null;
}

export function email(value) {
  const s = text(value, 254)?.toLowerCase() ?? null;
  if (!s) return null;
  // Deliberately loose: an imported address is kept even when odd, and nothing is sent until the vet chooses to.
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
}

/** { client } or { error } — never both. `name` is the only field a client cannot do without. */
export function normalizeClient(body = {}) {
  const name = text(body.name);
  if (!name) return { error: "name_required" };
  const docType = oneOf(body.doc_type, DOC_TYPES);
  return {
    client: {
      name,
      doc_type: docType,
      doc_number: docType ? text(body.doc_number, 40) : null,
      phone: text(body.phone, 40),
      email: email(body.email),
      address: text(body.address, 200),
      notes: text(body.notes, MAX_LONG),
      balance_note: text(body.balance_note, 200),
    },
  };
}

export function normalizePatient(body = {}) {
  const name = text(body.name);
  if (!name) return { error: "name_required" };
  return {
    patient: {
      name,
      species: text(body.species, 40),
      breed: text(body.breed, 80),
      sex: oneOf(body.sex, SEXES),
      birth_date: date(body.birth_date),
      weight_kg: weight(body.weight_kg),
      colour: text(body.colour, 40),
      microchip_id: text(body.microchip_id, 40),
      neutered: tristate(body.neutered),
      deceased_on: date(body.deceased_on),
      notes: text(body.notes, MAX_LONG),
      internal_notes: text(body.internal_notes, MAX_LONG),
    },
  };
}

/** A visit needs a date: without one it cannot sit anywhere in a history. */
export function normalizeVisit(body = {}) {
  const visitDate = date(body.visit_date);
  if (!visitDate) return { error: "visit_date_required" };
  return {
    visit: {
      visit_date: visitDate,
      reason: text(body.reason, 200),
      exam: text(body.exam, MAX_LONG),
      diagnosis: text(body.diagnosis, MAX_LONG),
      plan: text(body.plan, MAX_LONG),
      notes: text(body.notes, MAX_LONG),
      vet_name: text(body.vet_name, 120),
      weight_kg: weight(body.weight_kg),
    },
  };
}

export function normalizeTreatment(body = {}) {
  const name = text(body.name);
  if (!name) return { error: "name_required" };
  const kind = oneOf(body.kind, TREATMENT_KINDS);
  if (!kind) return { error: "kind_invalid" };
  return {
    treatment: {
      kind,
      name,
      given_on: date(body.given_on),
      next_due_on: date(body.next_due_on),
      lot: text(body.lot, 60),
      notes: text(body.notes, MAX_LONG),
    },
  };
}

// The clinic tables are missing until 0210 is applied by hand. Routes answer 503 rather than 500, the same shape the
// calendar entries use, so the panel can hide the screen instead of showing an error.
export function isMissingClinicTable(e) {
  return e?.code === "42P01" || /clinic_(clients|patients|visits|treatments).*does not exist/i.test(e?.message ?? "");
}

export function clinicUnavailableResponse() {
  return Response.json(
    { error: "The clinic file isn't switched on yet.", code: "clinic_file_unavailable" },
    { status: 503 },
  );
}

/** A LIKE pattern for a search box, with the wildcards a user types escaped. */
export function searchPattern(q) {
  const s = String(q ?? "").trim().slice(0, 60);
  return `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
