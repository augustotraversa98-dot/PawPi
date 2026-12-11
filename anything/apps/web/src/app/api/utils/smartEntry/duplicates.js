// "Ana already added the rabies vaccine on 10/12": before the owner saves, each proposed record is compared with what is
// already on that pet's file. A match marks the item (item.duplicate) and asks first, so the same vaccine is not saved
// twice by two people in the family. Pure functions: the parse route reads the rows (duplicateRows) and calls
// markDuplicates with them.
//
// What counts as the same thing:
//   • vaccination: the same vaccine (same family, e.g. "antirrábica" = "rabies", or the same name) given within
//     VACCINE_WINDOW_DAYS of the day the owner said (or of today, when they said no day);
//   • preventive_treatment: the same product or kind of treatment, given within TREATMENT_WINDOW_DAYS;
//   • medication: the same name, still running (no end date, or ending today or later);
//   • allergy / condition: the same name (they have no date that would make a second one different).
// Only vaccinations can be updated in place ("update theirs"); the other kinds offer skip or save anyway.

import { addDays, daysBetween, displayDate } from "./dates";
import { familyFor, normalizeName } from "./intervals";

export const VACCINE_WINDOW_DAYS = 30;
export const TREATMENT_WINDOW_DAYS = 7;
export const DUPLICATE_TYPES = Object.freeze(["vaccination", "preventive_treatment", "medication", "allergy", "condition"]);

const within = (a, b, days) => !!a && !!b && Math.abs(daysBetween(a, b)) <= days;

function sameName(kind, a, b) {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (kind) {
    const fx = familyFor(kind, x);
    if (fx && fx === familyFor(kind, y)) return true;
  }
  // "rabia" vs "vacuna rabia": one name inside the other, as whole words.
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 4 && ` ${long} `.includes(` ${short} `);
}

/** The row on file that this item repeats, or null. rows: what duplicateRows read for the item's pet. */
export function findDuplicate(item, rows, today) {
  const f = item?.fields || {};
  switch (item?.type) {
    case "vaccination": {
      const day = f.date_given || today;
      return (rows?.vaccinations || []).find((r) => sameName("vaccine", f.name, r.name) && within(r.date_given, day, VACCINE_WINDOW_DAYS)) || null;
    }
    case "preventive_treatment": {
      const day = f.last_given || today;
      return (
        (rows?.preventives || []).find(
          (r) =>
            within(r.last_given, day, TREATMENT_WINDOW_DAYS) &&
            (sameName("preventive", f.product_name, r.product_name) ||
              (!!f.treatment_type && f.treatment_type !== "other" && f.treatment_type === r.treatment_type)),
        ) || null
      );
    }
    case "medication":
      return (rows?.medications || []).find((r) => sameName(null, f.name, r.name) && (!r.end_date || r.end_date >= today)) || null;
    case "allergy":
      return (rows?.allergies || []).find((r) => sameName(null, f.allergen, r.allergen)) || null;
    case "condition":
      return (rows?.conditions || []).find((r) => sameName(null, f.condition, r.condition)) || null;
    default:
      return null;
  }
}

const RECORD_DAY = { vaccination: "date_given", preventive_treatment: "last_given" };
const RECORD_NAME = { vaccination: "name", preventive_treatment: "product_name", medication: "name", allergy: "allergen", condition: "condition" };

/** What the app needs about the match: who added it, when, what it is called, and whether it can be updated in place. */
export function describeDuplicate(type, row, callerId) {
  const day = RECORD_DAY[type] ? row[RECORD_DAY[type]] || null : null;
  const byYou = callerId != null && row.created_by_user_id != null && Number(row.created_by_user_id) === Number(callerId);
  return {
    record_id: row.id,
    name: String(row[RECORD_NAME[type]] || "").slice(0, 80),
    date: day,
    by: byYou ? null : row.created_by_name ? String(row.created_by_name).slice(0, 60) : null,
    by_you: byYou,
    // A vet's entry is theirs to correct; only a vaccination has an update route the app uses.
    can_update: type === "vaccination" && !row.added_by_provider_id && row.via_record_link !== true,
  };
}

const COPY = {
  en: {
    who: (d) => (d.by_you ? "You" : d.by || "Someone in the family"),
    head: (d, pet, when) => `${COPY.en.who(d)} already added ${d.name}${pet ? ` for ${pet}` : ""}${when ? ` on ${when}` : ""}.`,
    ask: (d) => (d.can_update ? "Skip it, save another one, or update the one on file?" : "Skip it or save another one?"),
  },
  es: {
    who: (d) => (d.by_you ? "Ya" : d.by ? `${d.by} ya` : "Alguien de la familia ya"),
    head: (d, pet, when) =>
      `${COPY.es.who(d)} ${d.by_you ? "cargaste" : "cargó"} ${d.name}${pet ? ` de ${pet}` : ""}${when ? ` el ${when}` : ""}.`,
    ask: (d) => (d.can_update ? "¿Lo salteo, guardo otro o actualizo el que ya está?" : "¿Lo salteo o guardo otro?"),
  },
};

/** "Ana ya cargó Antirrábica de Mango el 10/12/2026. ¿Lo salteo, guardo otro o actualizo el que ya está?" */
export function duplicateQuestion(locale, duplicate, petName) {
  const copy = locale === "es" ? COPY.es : COPY.en;
  const when = duplicate.date ? displayDate(duplicate.date, locale) : null;
  return `${copy.head(duplicate, petName, when)} ${copy.ask(duplicate)}`;
}

/**
 * The proposal with each repeated record marked and its question asked FIRST (before anything missing on it: no point
 * asking the date of something the owner will skip). Suggested reminders are left alone.
 *   rowsByPet: { [petId]: rows }, pets: [{ id, name }]
 */
export function markDuplicates(result, rowsByPet, { today, locale, callerId, pets = [] }) {
  if (!result || !Array.isArray(result.items) || result.items.length === 0) return result;
  const asked = [];
  const items = result.items.map((item) => {
    if (item.suggested || !DUPLICATE_TYPES.includes(item.type) || item.pet_id == null) return item;
    const row = findDuplicate(item, rowsByPet?.[item.pet_id], today);
    if (!row) return item;
    const duplicate = describeDuplicate(item.type, row, callerId);
    const petName = pets.length > 1 ? pets.find((p) => p.id === item.pet_id)?.name || null : null;
    asked.push({ item_id: item.id, field: "duplicate", text: duplicateQuestion(locale, duplicate, petName) });
    return { ...item, duplicate };
  });
  if (asked.length === 0) return result;
  return { ...result, items, questions: [...asked, ...(result.questions || [])] };
}

/** The earliest day a vaccination or treatment on file can be and still match something said for `today`. */
export const lookbackStart = (today) => addDays(today, -(VACCINE_WINDOW_DAYS + 366));
