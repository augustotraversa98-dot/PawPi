// The clinic file (migration 0210): clients, patients, visits and treatments that belong to the BUSINESS, for a vet
// who is switching from another system and whose clients do not have PawPi accounts yet.
//
// Pure helpers only — validation, normalising and the shape every route returns. No database, no auth, so they are
// unit-tested on their own (clinicFile.test.js). Writing SQL stays in the routes.
//
// A patient's `pet_id` is empty until the owner joins PawPi and claims it; nothing here sets it (that arrives with
// the invite + claim work). `internal_notes` is the clinic's own: it is returned to staff, and the claim flow will
// leave it behind unless the vet chooses otherwise (Tats, 2026-12-13).

import {
  BODY_SYSTEMS,
  SPECIES,
  VACCINE_KEYS,
  VISIT_TYPES,
} from "@/lib/medical/taxonomy";

export const DOC_TYPES = ["dni", "cuit", "passport"];

// The coded vocabulary lives in lib/medical/taxonomy.js, with its labels and the matching the importer proposes
// from; these routes only ever STORE a code the caller states, and the database pins the same keys (0211).
const SPECIES_KEYS = SPECIES;
const VISIT_TYPE_KEYS = VISIT_TYPES;
const BODY_SYSTEM_KEYS = BODY_SYSTEMS;
const VACCINE_CODE_KEYS = VACCINE_KEYS;
export const SEXES = ["male", "female", "unknown"];
export const TREATMENT_KINDS = ["vaccine", "deworming", "medication", "other"];

const MAX_SHORT = 120;
// A vet's history note can be long, and an import must not quietly shorten one. Cutting is still bounded (a column
// is not a dumping ground), but anything cut is REPORTED, never dropped in silence.
const MAX_LONG = 20000;

/** Trimmed text, or null for anything empty. Long values are cut rather than refused: an import should not fail on
 *  one chatty note. Whoever cares that it was cut asks `wasCut`. */
export function wasCut(value, max = MAX_SHORT) {
  if (value === null || value === undefined) return false;
  return String(value).trim().length > max;
}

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

/**
 * { client, issues } or { error } — never both. `name` is the only field a client cannot do without.
 *
 * NOTHING IS DROPPED IN SILENCE. Every value this could not store as given comes back in `issues`, so the importer
 * can show the row for the vet to fix and the panel can say what it did not take. The original file is kept either
 * way, and the importer holds every raw cell, so nothing is ever lost — only flagged.
 */
export function normalizeClient(body = {}) {
  const name = text(body.name);
  if (!name) return { error: "name_required" };
  const issues = [];
  const docType = oneOf(body.doc_type, DOC_TYPES);
  // A number with an unrecognised type is KEPT, not thrown away with the type: a DNI is how a clinic finds a person
  // again, and losing it to the word "Libreta" in the type column would be the worst kind of quiet loss.
  const docNumber = text(body.doc_number, 40);
  if (docNumber && !docType) issues.push({ field: "doc_type", code: "doc_type_unknown", value: text(body.doc_type, 40) });
  const mail = email(body.email);
  if (!mail && text(body.email, 254)) issues.push({ field: "email", code: "email_invalid", value: text(body.email, 254) });
  if (wasCut(body.notes, MAX_LONG)) issues.push({ field: "notes", code: "text_cut" });
  return {
    client: {
      name,
      doc_type: docType,
      doc_number: docNumber,
      phone: text(body.phone, 40),
      email: mail,
      address: text(body.address, 200),
      notes: text(body.notes, MAX_LONG),
      balance_note: text(body.balance_note, 200),
    },
    issues,
  };
}

/** The columns an edit of a client may touch, in the order the routes write them. */
export const CLIENT_PATCH_FIELDS = [
  "name", "doc_type", "doc_number", "phone", "email", "address", "notes", "balance_note",
];

/** The columns an edit of a patient may touch. */
export const PATIENT_PATCH_FIELDS = [
  "name", "species", "species_key", "breed", "sex", "birth_date", "weight_kg", "colour", "microchip_id",
  "neutered", "deceased_on", "notes", "internal_notes",
];

/**
 * PATCH semantics for the clinic file: a field the caller did not send keeps the value it already has.
 *
 * The routes normalize a WHOLE row, so `PATCH { name: "Ana" }` used to answer 200 and quietly null the phone, the
 * email, the address and the notes a clinic had spent years filling in. Years of a record must not be lost to an
 * edit that never mentioned those fields. Sending a field explicitly as null still clears it, on purpose.
 *
 * Returns the fields the body actually carries, and a body merged over the stored row so the normalizer can still
 * validate the row as a whole (`name` is required, and the caller may well not have sent it).
 */
export function patchFields(current = {}, body = {}, fields = []) {
  const given = fields.filter((field) => Object.prototype.hasOwnProperty.call(body ?? {}, field));
  const merged = {};
  for (const field of fields) merged[field] = current?.[field] ?? null;
  for (const field of given) merged[field] = body[field];
  return { given, merged };
}

export function normalizePatient(body = {}) {
  const name = text(body.name);
  if (!name) return { error: "name_required" };
  const issues = [];
  // The CODE beside the TEXT: `species` keeps what the clinic wrote, `species_key` is the stable key (0178/0211).
  // It is only ever what the caller states — the importer proposes it and the vet confirms; nothing here guesses.
  const speciesKey = oneOf(body.species_key, SPECIES_KEYS);
  if (body.species_key && !speciesKey) {
    issues.push({ field: "species_key", code: "species_key_unknown", value: text(body.species_key, 40) });
  }
  if (body.weight_kg !== undefined && body.weight_kg !== null && body.weight_kg !== "" && weight(body.weight_kg) === null) {
    issues.push({ field: "weight_kg", code: "weight_unreadable", value: text(body.weight_kg, 40) });
  }
  for (const field of ["birth_date", "deceased_on"]) {
    if (body[field] && date(body[field]) === null) {
      issues.push({ field, code: "date_unreadable", value: text(body[field], 40) });
    }
  }
  for (const field of ["notes", "internal_notes"]) {
    if (wasCut(body[field], MAX_LONG)) issues.push({ field, code: "text_cut" });
  }
  return {
    patient: {
      name,
      species: text(body.species, 40),
      species_key: speciesKey,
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
    issues,
  };
}

/** A visit needs a date: without one it cannot sit anywhere in a history. */
export function normalizeVisit(body = {}) {
  const visitDate = date(body.visit_date);
  if (!visitDate) return { error: "visit_date_required" };
  const issues = [];
  const visitType = oneOf(body.visit_type, VISIT_TYPE_KEYS);
  if (body.visit_type && !visitType) {
    issues.push({ field: "visit_type", code: "visit_type_unknown", value: text(body.visit_type, 40) });
  }
  const systems = [];
  for (const raw of Array.isArray(body.body_systems) ? body.body_systems.slice(0, 20) : []) {
    const key = oneOf(raw, BODY_SYSTEM_KEYS);
    if (key) {
      if (!systems.includes(key)) systems.push(key);
    } else {
      issues.push({ field: "body_systems", code: "body_system_unknown", value: text(raw, 40) });
    }
  }
  for (const field of ["exam", "diagnosis", "plan", "notes", "internal_notes"]) {
    if (wasCut(body[field], MAX_LONG)) issues.push({ field, code: "text_cut" });
  }
  return {
    visit: {
      visit_date: visitDate,
      visit_type: visitType,
      body_systems: systems,
      reason: text(body.reason, 200),
      exam: text(body.exam, MAX_LONG),
      diagnosis: text(body.diagnosis, MAX_LONG),
      plan: text(body.plan, MAX_LONG),
      notes: text(body.notes, MAX_LONG),
      internal_notes: text(body.internal_notes, MAX_LONG),
      vet_name: text(body.vet_name, 120),
      weight_kg: weight(body.weight_kg),
    },
    issues,
  };
}

export function normalizeTreatment(body = {}) {
  const name = text(body.name);
  if (!name) return { error: "name_required" };
  const kind = oneOf(body.kind, TREATMENT_KINDS);
  if (!kind) return { error: "kind_invalid" };
  const issues = [];
  // Only a vaccine carries a vaccine key (the 0211 constraint says so too).
  const vaccineKey = kind === "vaccine" ? oneOf(body.vaccine_key, VACCINE_CODE_KEYS) : null;
  if (body.vaccine_key && !vaccineKey) {
    issues.push({
      field: "vaccine_key",
      code: kind === "vaccine" ? "vaccine_key_unknown" : "vaccine_key_not_applicable",
      value: text(body.vaccine_key, 40),
    });
  }
  for (const field of ["given_on", "next_due_on"]) {
    if (body[field] && date(body[field]) === null) {
      issues.push({ field, code: "date_unreadable", value: text(body[field], 40) });
    }
  }
  if (wasCut(body.notes, MAX_LONG)) issues.push({ field: "notes", code: "text_cut" });
  return {
    treatment: {
      kind,
      vaccine_key: vaccineKey,
      name,
      given_on: date(body.given_on),
      next_due_on: date(body.next_due_on),
      lot: text(body.lot, 60),
      notes: text(body.notes, MAX_LONG),
      internal_notes: text(body.internal_notes, MAX_LONG),
    },
    issues,
  };
}

// The clinic tables are missing until 0210 is applied by hand. Routes answer 503 rather than 500, the same shape the
// calendar entries use, so the panel can hide the screen instead of showing an error.
export function isMissingClinicTable(e) {
  return e?.code === "42P01" || /clinic_(clients|patients|visits|treatments|appointments|patient_alerts).*does not exist/i.test(e?.message ?? "");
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
