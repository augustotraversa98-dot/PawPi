// The electronic veterinary prescription (RVE, "receta veterinaria electrónica") that SENASA's SIGTRAZAVET will
// receive: what Resolución SENASA 654/2026 (B.O. 21-07-2026, Art. 17-18) says it must carry, the validators for
// the Argentine identifiers on it, and PawPi's own neutral payload for a registry adapter (./registry.js).
//
// ASSUMPTIONS (SENASA has published no API, schema or field names yet; docs/sigtrazavet-readiness.md):
//   • The field list follows Art. 18 of the resolution. Names below are PawPi's, NOT SENASA's.
//   • SENASA does not say which product identifier it keys on. We carry both the SENASA registration number
//     ("certificado de uso y comercialización") and the GTIN barcode, plus lot, and send whatever is filled in.
//   • Validity: 30 days for companion and combined RVEs, 45 days for acquisition (Art. 18 a, c, d). A treatment-only
//     RVE has no stated validity (it does not authorise a purchase), so valid_until stays empty for it.
//   • Diagnosis is not in Res. 654 but is in the human e-prescription rules (Res. MS 2214/2025): optional here.
// Leaf module: no DB, no React. Used by the API routes, the panel form and the tests.

export const RVE_TYPES = ["companion", "acquisition", "treatment", "acquisition_treatment"];
export const OWNER_DOC_TYPES = ["dni", "cuit", "passport"];

// Art. 18: days a prescription can be used from the day it is issued. null = no validity stated.
export const RVE_VALID_DAYS = { companion: 30, acquisition: 45, treatment: null, acquisition_treatment: 30 };

// What each RVE type must carry before it can go to the registry (Art. 18). Keys are prescriptions columns, except
// pet_* which come from the pet record at submit time. The vet's matrícula is required by the provincial colegios
// and by the human rules; Res. 654 identifies the vet by CUIT (Clave Fiscal login), so we ask for both.
const PRESCRIBER = ["prescriber_license_number", "prescriber_license_jurisdiction", "prescriber_cuit"];
const PRODUCT = ["drug_name", "product_presentation", "quantity"];
const POSOLOGY = ["dose", "frequency", "duration", "route"];

export const RVE_REQUIRED = {
  companion: [...PRESCRIBER, "owner_doc_type", "owner_doc_number", "pet_name", "pet_species", ...PRODUCT, ...POSOLOGY],
  acquisition: [...PRESCRIBER, "renspa", "pet_species", ...PRODUCT],
  treatment: [...PRESCRIBER, "renspa", "pet_species", "animal_count", ...PRODUCT, ...POSOLOGY, "withdrawal_period"],
  acquisition_treatment: [
    ...PRESCRIBER,
    "renspa",
    "pet_species",
    "animal_count",
    ...PRODUCT,
    ...POSOLOGY,
    "withdrawal_period",
  ],
};

const digits = (v) => String(v ?? "").replace(/\D/g, "");

/** GS1 check digit for GTIN-8/12/13/14. */
export function isValidGtin(value) {
  const s = digits(value);
  if (!/^(\d{8}|\d{12,14})$/.test(s) || s !== String(value).trim()) return false;
  const body = s.slice(0, -1).split("").reverse();
  const sum = body.reduce((acc, d, i) => acc + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === Number(s.at(-1));
}

/** Argentine CUIT/CUIL: 11 digits with the mod-11 check digit (dashes allowed on input). */
export function isValidCuit(value) {
  const s = digits(value);
  if (s.length !== 11) return false;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((acc, w, i) => acc + w * Number(s[i]), 0);
  let check = 11 - (sum % 11);
  if (check === 11) check = 0;
  if (check === 10) check = 9; // the rare "23/24" prefix case; ARCA reissues those, we accept 9
  return check === Number(s[10]);
}

/** DNI: 7 or 8 digits (dots allowed on input). */
export function isValidDni(value) {
  return /^\d{7,8}$/.test(digits(value)) && /^[\d.\s]+$/.test(String(value).trim());
}

export function isValidOwnerDoc(type, number) {
  if (type === "dni") return isValidDni(number);
  if (type === "cuit") return isValidCuit(number);
  if (type === "passport") return /^[A-Za-z0-9]{5,20}$/.test(String(number ?? "").trim());
  return false;
}

/** valid_until for a type issued at `issuedAt` (Date or ISO), or null. */
export function validUntilFor(type, issuedAt = new Date()) {
  const days = RVE_VALID_DAYS[type];
  if (!days) return null;
  const d = new Date(issuedAt);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
}

const text = (v, max) => {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.slice(0, max);
};

/**
 * The RVE fields of an issue request, cleaned. Every field is optional at issue time (a vet can record a
 * prescription before SENASA's platform opens), but what IS sent must be well-formed.
 * Returns { fields, errors }: fields are prescriptions columns; errors are stable codes for the panel.
 */
export function parseRveInput(body = {}, { now = new Date() } = {}) {
  const errors = [];
  const fields = {
    rve_type: body.rve_type ?? null,
    diagnosis: text(body.diagnosis, 2000),
    product_senasa_reg: text(body.product_senasa_reg, 64),
    product_gtin: text(body.product_gtin, 14) ? digits(body.product_gtin) : null,
    product_lot: text(body.product_lot, 64),
    product_presentation: text(body.product_presentation, 200),
    active_ingredient: text(body.active_ingredient, 200),
    owner_doc_type: body.owner_doc_type ?? null,
    owner_doc_number: text(body.owner_doc_number, 32),
    prescriber_license_number: text(body.prescriber_license_number, 32),
    prescriber_license_jurisdiction: text(body.prescriber_license_jurisdiction, 64),
    prescriber_cuit: text(body.prescriber_cuit, 13) ? digits(body.prescriber_cuit) : null,
    renspa: text(body.renspa, 32),
    animal_count: body.animal_count == null || body.animal_count === "" ? null : Number(body.animal_count),
    withdrawal_period: text(body.withdrawal_period, 200),
  };

  if (fields.rve_type !== null && !RVE_TYPES.includes(fields.rve_type)) errors.push("rve_type");
  if (fields.product_gtin !== null && !isValidGtin(fields.product_gtin)) errors.push("gtin");
  if (fields.prescriber_cuit !== null && !isValidCuit(fields.prescriber_cuit)) errors.push("cuit");
  if (fields.owner_doc_type !== null && !OWNER_DOC_TYPES.includes(fields.owner_doc_type)) errors.push("owner_doc");
  if (fields.owner_doc_number !== null) {
    if (!fields.owner_doc_type || !isValidOwnerDoc(fields.owner_doc_type, fields.owner_doc_number)) {
      errors.push("owner_doc");
    } else if (fields.owner_doc_type !== "passport") {
      fields.owner_doc_number = digits(fields.owner_doc_number);
    }
  }
  if (fields.animal_count !== null && !(Number.isInteger(fields.animal_count) && fields.animal_count >= 1)) {
    errors.push("animal_count");
  }
  fields.valid_until = fields.rve_type ? validUntilFor(fields.rve_type, now) : null;
  return { fields, errors: [...new Set(errors)] };
}

/** Age in whole years and months from a birthday, or null. */
export function ageFrom(birthday, now = new Date()) {
  if (!birthday) return null;
  const b = new Date(birthday);
  if (Number.isNaN(b.getTime())) return null;
  let months = (now.getUTCFullYear() - b.getUTCFullYear()) * 12 + (now.getUTCMonth() - b.getUTCMonth());
  if (now.getUTCDate() < b.getUTCDate()) months -= 1;
  if (months < 0) return null;
  return { years: Math.floor(months / 12), months: months % 12 };
}

/** The required fields a prescription (+ its pet) still lacks for its RVE type. Empty = ready to send. */
export function missingForRegistry(rx, pet = {}) {
  const type = rx?.rve_type;
  if (!type || !RVE_REQUIRED[type]) return ["rve_type"];
  const source = {
    ...rx,
    pet_name: pet.name,
    pet_species: pet.species,
  };
  return RVE_REQUIRED[type].filter((k) => source[k] == null || String(source[k]).trim() === "");
}

/**
 * PawPi's registry-neutral RVE document: the one object a registry adapter maps to the official format.
 * Shape version "pawpi.rve.v1". Nothing here is SENASA's naming.
 */
export function buildRvePayload({ rx, pet = {}, provider = {}, now = new Date() }) {
  return {
    schema: "pawpi.rve.v1",
    rxUid: rx.rx_uid,
    type: rx.rve_type,
    issuedAt: new Date(rx.issued_at ?? now).toISOString(),
    validUntil: rx.valid_until ? new Date(rx.valid_until).toISOString() : null,
    prescriber: {
      cuit: rx.prescriber_cuit ?? null,
      licenseNumber: rx.prescriber_license_number ?? null,
      licenseJurisdiction: rx.prescriber_license_jurisdiction ?? null,
      establishment: provider.name ?? null,
    },
    owner: {
      docType: rx.owner_doc_type ?? null,
      docNumber: rx.owner_doc_number ?? null,
      name: pet.owner_name ?? null,
    },
    animal: {
      name: pet.name ?? null,
      species: pet.species ?? null,
      breed: pet.breed ?? null,
      age: ageFrom(pet.birthday, now),
      microchip: pet.microchip_id ?? null,
      renspa: rx.renspa ?? null,
      count: rx.animal_count ?? null,
    },
    diagnosis: rx.diagnosis ?? null,
    items: [
      {
        name: rx.drug_name,
        activeIngredient: rx.active_ingredient ?? null,
        strength: rx.strength ?? null,
        presentation: rx.product_presentation ?? null,
        senasaRegistration: rx.product_senasa_reg ?? null,
        gtin: rx.product_gtin ?? null,
        lot: rx.product_lot ?? null,
        quantity: rx.quantity ?? null,
        dose: rx.dose ?? null,
        frequency: rx.frequency ?? null,
        duration: rx.duration ?? null,
        route: rx.route ?? null,
        withdrawalPeriod: rx.withdrawal_period ?? null,
      },
    ],
    instructions: rx.instructions ?? null,
  };
}
