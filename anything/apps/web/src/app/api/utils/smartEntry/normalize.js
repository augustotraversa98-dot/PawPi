// Turn the model's raw tool input into the proposal the app shows. NOTHING the model says is trusted:
//   • only known item types and known fields survive; an invalid item is dropped, never the whole answer;
//   • names, doses, clinics, vets and notes must appear in the owner's own text, otherwise they are removed ("never invent");
//   • every date is re-checked here: real calendar day, not before the pet's birthday, nothing "given" in the future;
//   • suggested reminders are built HERE from the owner's words or the reviewed typical-interval table, never by the model.
// The result is a proposal: this module writes nothing and has no database access.

import {
  APPETITES,
  USUALS,
  CARE_TYPES,
  CONFIDENCE,
  ITEM_TYPES,
  LOG_KINDS,
  MAX_COURSE_DAYS,
  MAX_PERIOD_DAYS,
  MONTHS_REPEAT,
  REPEATS,
  REPEAT_MONTHS,
  ROUTINE_KINDS,
  TREATMENT_TYPES,
  SEARCH_KINDS,
  TYPE_FIELDS,
  requiredFields,
} from "./schema";
import { addDays, addMonths, daysBetween, realDate } from "./dates";
import { familyFor, normalizeName, typicalIntervalMonths } from "./intervals";
import { courseDays, medicationTimes } from "./frequency";
import { badDateQuestion, missingQuestion, overdueQuestion, typicalHint, vetVisitTitle } from "./questions";


export const MAX_ITEMS = 20;
const MAX_QUESTIONS = 20;
const MAX_QUESTION_LENGTH = 200;
const MAX_SHORT = 120;
const MAX_LONG = 1000;
const OLDEST_DATE = "1990-01-01";

// Dates of things that already happened.
export const PAST_DATES = new Set(["date_given", "last_given", "date", "end_date", "diagnosed_date", "note_date"]);
export const DATE_KEYS = new Set([...PAST_DATES, "expires_on", "next_due", "start_date", "appointment_date"]);
const LONG_KEYS = new Set(["notes", "note", "reason"]);
// Species a heat cycle can be logged for — same list as the mobile app's utils/reproductiveCycle.js.
const CYCLE_SPECIES = ["dog", "cat"];

// Free text that has to be the owner's own words.
const GROUNDED_KEYS = new Set([
  "name", "product_name", "dose", "frequency", "clinic_name", "clinic", "veterinarian", "vet_name", "prescribed_by",
  "allergen", "condition", "reaction", "food_name", "amount", "title", "reason", "notes", "note",
]);

// Words that name the kind of thing, not the thing: alone they are "not said" and the owner is asked.
const GENERIC_NAMES = {
  vaccination: /^((la|el|una?|a|an|the) )?(vaccine|vaccines|vaccination|shot|shots|jab|booster|dose|vacuna|vacunas|vacunacion|refuerzo|dosis|inyeccion)$/,
  medication: /^((la|el|una?|a|an|the) )?(pill|pills|medicine|medication|meds|drug|pastilla|pastillas|medicamento|medicacion|remedio|comprimido)$/,
  preventive_treatment: /^((la|el|una?|a|an|the) )?(treatment|product|tratamiento|producto)$/,
};
// Words a model may add around the owner's own word ("rabies vaccine" for "la rabies"): not required to appear in the text.
const FILLER = new Set(["vaccine", "vaccination", "shot", "vacuna", "de", "del", "la", "el", "the", "a", "an", "of", "contra"]);

// Letters and digits split apart ("5mg" = "5 mg"), accents and punctuation removed.
const comparable = (value) =>
  normalizeName(value)
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/([a-z])(\d)/g, "$1 $2");

/** True when the value is something the owner wrote: the phrase itself, or every meaningful word of it. */
export function isGrounded(value, text) {
  const needle = comparable(value);
  if (!needle) return false;
  const hay = ` ${comparable(text)} `;
  if (hay.includes(` ${needle} `)) return true;
  const words = needle.split(" ").filter((w) => !FILLER.has(w));
  return words.length > 0 && words.every((w) => hay.includes(` ${w} `));
}

const cleanString = (value, max) => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const s = String(value).replace(/\s+/g, " ").trim();
  if (!s || /^(null|undefined|n\/a|unknown)$/i.test(s)) return null;
  return s.slice(0, max);
};

const pick = (value, allowed) => {
  const v = String(value).trim().toLowerCase().replace(/[\s-]+/g, "_");
  return allowed.includes(v) ? v : null;
};

function cleanTime(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value).trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

function cleanTimes(value) {
  const list = String(value).split(/[,;]/).map(cleanTime).filter(Boolean);
  const unique = [...new Set(list)].sort().slice(0, 8);
  return unique.length ? unique : null;
}

function cleanNumber(value, { min, max, integer = false }) {
  const s = String(value).trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (integer && !Number.isInteger(n)) return null;
  return n >= min && n <= max ? n : null;
}

const WEIGHT_UNITS = { kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg", kilogramos: "kg", lb: "lbs", lbs: "lbs", pound: "lbs", pounds: "lbs", libra: "lbs", libras: "lbs" };
const SEVERITIES = { mild: "Mild", leve: "Mild", moderate: "Moderate", moderada: "Moderate", moderado: "Moderate", severe: "Severe", grave: "Severe", severa: "Severe", severo: "Severe" };
const STATUSES = { active: "active", activa: "active", activo: "active", managed: "managed", controlada: "managed", controlado: "managed", resolved: "resolved", resuelta: "resolved", resuelto: "resolved" };

export function cleanValue(key, raw) {
  if (DATE_KEYS.has(key)) return String(raw).trim(); // checked against the calendar in checkDates
  switch (key) {
    case "appointment_time":
    case "time":
      return cleanTime(raw);
    case "times":
      return cleanTimes(raw);
    case "weight":
      return cleanNumber(raw, { min: 0.05, max: 400 });
    case "duration_minutes":
      return cleanNumber(raw, { min: 1, max: 1440, integer: true });
    case "distance_km":
      return cleanNumber(raw, { min: 0.01, max: 500 });
    case "episodes":
      return cleanNumber(raw, { min: 1, max: 99, integer: true });
    case "course_days":
      return cleanNumber(raw, { min: 1, max: MAX_COURSE_DAYS, integer: true });
    case "weight_unit":
      return WEIGHT_UNITS[normalizeName(raw)] ?? null;
    case "severity":
      return SEVERITIES[normalizeName(raw)] ?? null;
    case "status":
      return STATUSES[normalizeName(raw)] ?? null;
    case "log_kind":
      return pick(raw, LOG_KINDS);
    case "routine_kind":
      return pick(raw, ROUTINE_KINDS);
    case "care_type":
      return pick(raw, CARE_TYPES);
    case "appetite":
      return pick(raw, APPETITES);
    case "usual":
      return pick(raw, USUALS);
    case "treatment_type":
      return pick(raw, TREATMENT_TYPES);
    case "search_kind":
      return pick(raw, SEARCH_KINDS);
    case "repeat":
      return pick(raw, [...REPEATS, "once"]);
    default:
      return cleanString(raw, LONG_KEYS.has(key) ? MAX_LONG : MAX_SHORT);
  }
}

function readFields(type, rawFields) {
  const fields = {};
  if (!Array.isArray(rawFields)) return fields;
  const allowed = new Set(TYPE_FIELDS[type]);
  for (const entry of rawFields) {
    const key = entry?.key;
    if (!allowed.has(key) || key in fields) continue;
    if (typeof entry.value !== "string" && typeof entry.value !== "number") continue;
    if (String(entry.value).trim() === "") continue;
    const value = cleanValue(key, entry.value);
    if (value !== null && value !== "") fields[key] = value;
  }
  return fields;
}

// Remove text the owner never wrote. The required note of a vet note / health log falls back to the owner's own quote.
function groundFields(type, fields, text, quote) {
  for (const key of Object.keys(fields)) {
    if (!GROUNDED_KEYS.has(key)) continue;
    const generic = (key === "name" || key === "product_name") && GENERIC_NAMES[type]?.test(normalizeName(fields[key]));
    if (!generic && isGrounded(fields[key], text)) continue;
    delete fields[key];
    if (quote && ((type === "vet_note" && key === "note") || (type === "health_log" && key === "notes"))) {
      fields[key] = quote;
    }
  }
}

/** Delete impossible dates; returns the keys that were removed. */
function checkDates(type, fields, { today, birthday }) {
  const bad = [];
  const drop = (key) => {
    delete fields[key];
    bad.push(key);
  };
  for (const key of Object.keys(fields)) {
    if (!DATE_KEYS.has(key)) continue;
    const day = realDate(fields[key]);
    if (!day || day < OLDEST_DATE || (birthday && day < birthday)) drop(key);
    else if (PAST_DATES.has(key) && day > today) drop(key);
    else if (key === "appointment_date" && day > addMonths(today, 60)) drop(key);
    else if (key === "start_date" && day > addMonths(today, 12)) drop(key);
    else if (type === "reminder" && key === "next_due" && day < today) drop(key);
    else fields[key] = day;
  }
  const given = fields.date_given ?? fields.last_given;
  for (const key of ["expires_on", "next_due"]) {
    if (type !== "reminder" && given && fields[key] && fields[key] < given) drop(key);
  }
  // A period: from `date` to `end_date`, both days counted, at most MAX_PERIOD_DAYS. A one-day "period" is just the day.
  if (fields.end_date !== undefined) {
    if (!fields.date || fields.end_date < fields.date || daysBetween(fields.date, fields.end_date) + 1 > MAX_PERIOD_DAYS) {
      drop("end_date");
    } else if (fields.end_date === fields.date) {
      delete fields.end_date;
    }
  }
  return bad;
}

// A weight the owner never wrote as digits may be right (spoken as words) but is not pre-selected.
function weightWasWritten(weight, text) {
  const written = String(text).match(/\d+([.,]\d+)?/g) || [];
  return written.some((n) => Number(n.replace(",", ".")) === weight);
}

/**
 * "For 7 days": the last day of the course, counted from the day it starts (both days counted). course_days only feeds
 * this: the record keeps end_date, never the count.
 *   medication: from start_date or today · routine (medication): from today · reminder (medication): from next_due.
 */
function courseEnd(type, fields, today) {
  if (fields.course_days === undefined) return;
  const days = fields.course_days;
  if (type !== "medication") delete fields.course_days;
  const medicationKind =
    type === "medication" ||
    (type === "routine" && fields.routine_kind === "medication") ||
    (type === "reminder" && fields.care_type === "medication");
  if (!medicationKind) return;
  const start = type === "medication" ? fields.start_date || today : type === "reminder" ? fields.next_due || today : today;
  fields.end_date = addDays(start, days - 1);
}

/** True for an item that is a medicine given on a schedule: a medication, a medication routine or a medication reminder. */
const isMedicationKind = (type, fields) =>
  type === "medication" ||
  (type === "routine" && fields.routine_kind === "medication") ||
  (type === "reminder" && fields.care_type === "medication");

/**
 * "Cada 12 horas", "dos veces al día", "por 7 días": what the model left out of a medicine's schedule, read from the
 * owner's own words (the frequency field, else the quote). A medication said with a clear daily frequency then always
 * gets its dose times, so its reminder is offered and saved (Tats, 2026-12-12: "antibiótico cada 12 horas" saved no
 * reminder). Times the model already read stay unless they contradict the frequency (one time for "cada 12 horas").
 */
function fillSchedule(type, fields, quote) {
  if (!isMedicationKind(type, fields)) return;
  if (fields.repeat && fields.repeat !== "daily") return;
  const said = [fields.frequency, quote].filter(Boolean);
  const times = said.map(medicationTimes).find(Boolean);
  if (times) {
    if (!fields.times || fields.times.length !== times.length) fields.times = times;
    if (type !== "routine") fields.repeat = "daily";
  }
  if (fields.course_days === undefined) {
    const days = said.map(courseDays).find((n) => Number.isInteger(n) && n >= 1 && n <= MAX_COURSE_DAYS);
    if (days) fields.course_days = days;
  }
}

// "200 gramos de carne" in amount: the quantity is the amount, the food is the food ("Alimento" was left empty).
const AMOUNT_OF_FOOD =
  /^\s*(\d+(?:[.,]\d+)?|medio|media|una?|dos|tres|cuatro|half|one|two|three|four)\s*(g|gr|grs|gramos?|grams?|kg|kgs|kilos?|ml|l|litros?|liters?|tazas?|cups?|latas?|cans?|porci[oó]n(?:es)?|portions?|oz|cucharadas?|scoops?|sobres?|pouch(?:es)?)\.?\s+(?:de|of)\s+(.+?)\s*$/i;
const UNIT_SHORT = { g: "g", gr: "g", grs: "g", gramo: "g", gramos: "g", gram: "g", grams: "g", kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg" };
const MEAL_WORDS = /\b(desayuno|almuerzo|merienda|cena|breakfast|lunch|dinner|supper)\b/gi;

function splitFood(type, fields, quote) {
  if (type !== "health_log" || fields.log_kind !== "food") return;
  if (!fields.food_name && fields.amount) {
    const match = fields.amount.match(AMOUNT_OF_FOOD);
    if (match) {
      const unit = UNIT_SHORT[match[2].toLowerCase()] ?? match[2];
      fields.amount = `${match[1]} ${unit}`;
      fields.food_name = match[3].replace(/[.;]+$/, "");
    }
  }
  // "Comió el desayuno, almuerzo y cena": one food log for the day, the meals named in its note.
  if (!fields.notes && quote) {
    const meals = [...new Set((quote.match(MEAL_WORDS) || []).map((w) => w.toLowerCase()))];
    if (meals.length > 1) fields.notes = meals.join(", ");
  }
}

function buildItem(raw, ctx) {
  if (!raw || typeof raw !== "object" || !ITEM_TYPES.includes(raw.type)) return null;
  let type = raw.type;
  const quoteText = cleanString(raw.source_quote, MAX_LONG);
  const quoted = !!quoteText && comparable(ctx.text).includes(comparable(quoteText));
  const quote = quoted ? quoteText : "";
  let confidence = CONFIDENCE.includes(raw.confidence) ? raw.confidence : "low";
  if (!quoted) confidence = "low";
  const extra = {};

  const fields = readFields(type, raw.fields);
  if (type !== "unsupported" && Object.keys(fields).length === 0 && !quote) return null;
  groundFields(type, fields, ctx.text, quote);
  fillSchedule(type, fields, quote);
  splitFood(type, fields, quote);
  const badDates = checkDates(type, fields, ctx);
  if (type === "weight" && fields.weight !== undefined && !weightWasWritten(fields.weight, ctx.text)) confidence = "low";
  // Eating less or more than usual IS "something changed" (the food tracker's own rule).
  if (type === "health_log" && (fields.appetite === "low" || fields.appetite === "high")) fields.usual = "changed";
  if (type === "health_log" && fields.log_kind !== "food") delete fields.appetite;
  // A heat only makes sense for a female dog or cat (Tats, "Design estrus cycle tracking feature" — dogs and cats
  // only, for now). Spay status is not checked here (the app's own POST route does not check it either).
  if (type === "reproductive_cycle" && (ctx.gender !== "female" || !CYCLE_SPECIES.includes(String(ctx.species || "").toLowerCase()))) {
    type = "unsupported";
  }

  if (type === "vaccination" && !fields.expires_on && fields.next_due && fields.date_given) fields.expires_on = fields.next_due;
  if (type === "vet_appointment" && !fields.title) fields.title = fields.reason?.slice(0, MAX_SHORT) || vetVisitTitle(ctx.locale);
  if (type === "reminder") {
    // "La antirrábica en 6 meses": the owner gave the day, not a repeat, so it is ONE reminder on that day ("Única vez").
    // The card offers every repeat if it does come back. A medication reminder is a dose course: it needs its repeat.
    if (!fields.repeat && fields.care_type !== "medication") fields.repeat = "once";
    // A one-time dose course is not something Medical Care can hold.
    if (fields.repeat === "once" && fields.care_type === "medication") {
      return { item: { type: "unsupported", fields: { summary: quote, reason: "one_time_reminder" }, source_quote: quote, confidence, missing: [] } };
    }
    fields.care_type = fields.care_type || "other";
    if (!fields.title && quote) fields.title = quote.slice(0, MAX_SHORT);
  }
  courseEnd(type, fields, ctx.today);
  // A search is never saved: the app shows it with a button that runs it (query in the owner's words, else the quote).
  if (type === "search") {
    if (!quote) return null;
    const query = (fields.query && comparable(ctx.text).includes(comparable(fields.query)) ? fields.query : quote).slice(0, 200);
    const kind = fields.search_kind === "product" ? { search_kind: "product" } : {};
    return { item: { type: "unsupported", fields: { summary: quote, reason: "search", query, ...kind }, source_quote: quote, confidence, missing: [] } };
  }
  // "¿Qué podés hacer?": the app answers with what it can do for this pet (its own copy, never the model's).
  // "¿Qué vacunas necesita?": answered by the app from the Argentina checklist and the pet's file (never by the model).
  if (type === "help" || type === "vaccine_question") {
    const reason = type === "help" ? "help" : "vaccines";
    return { item: { type: "unsupported", fields: { summary: quote || "", reason }, source_quote: quote || "", confidence, missing: [] } };
  }
  if (type === "unsupported") {
    if (!quote) return null;
    return { item: { type, fields: { summary: quote, reason: "not_supported" }, source_quote: quote, confidence, missing: [] } };
  }

  // Rule 16: something happened on SOME days of a period and the owner did not say which ("esta semana Mango corrió").
  // The item keeps the period and cannot be saved until the owner picks the days (the app offers each day as a chip).
  let askDays = false;
  if (type === "health_log" && raw.question_field === "days" && fields.date) {
    if (!fields.end_date && fields.date < ctx.today && daysBetween(fields.date, ctx.today) + 1 <= MAX_PERIOD_DAYS) {
      fields.end_date = ctx.today;
    }
    askDays = !!fields.end_date;
  }
  const missing = [...requiredFields(type, fields).filter((key) => fields[key] === undefined), ...(askDays ? ["days"] : [])];
  const question = cleanString(raw.question, MAX_QUESTION_LENGTH);
  const questionField = askDays ? "days" : TYPE_FIELDS[type].includes(raw.question_field) ? raw.question_field : "";
  if (type === "health_log" && fields.end_date) extra.period_days = daysBetween(fields.date, fields.end_date) + 1;
  if (askDays) extra.ask_days = true;
  return {
    extra,
    item: { type, fields, source_quote: quote, confidence, missing },
    badDates,
    // A model question about "days" that no longer applies (no period left) is dropped rather than asked about nothing.
    modelQuestion: question && !(raw.question_field === "days" && !askDays) ? { field: questionField, text: question } : null,
  };
}

// Fields that only fed the suggestion are not part of the record the app saves.
const SUGGESTION_ONLY = { vaccination: ["next_due", "repeat"], medication: ["repeat", "times", "course_days"], preventive_treatment: ["repeat"] };
const MEDICATION_REPEATS = ["daily", "weekly", "biweekly", "monthly"];
const PREVENTIVE_CARE = { flea_tick_monthly: "flea_tick", flea_tick_12_weeks: "flea_tick", deworming: "deworming", heartworm: "heartworm" };
const CARE_GROUP = { vaccine: "vaccination", medication: "medication", flea_tick: "preventive_treatment", deworming: "preventive_treatment", heartworm: "preventive_treatment" };

/**
 * A vaccine reminder with a day ("volver a dar dentro de 6 meses"): the app offers to look for a vet visit for it. Only an
 * offer: the app opens the Services search, nothing is booked.
 */
function bookVetOffer(item) {
  return item.type === "reminder" && item.fields?.care_type === "vaccine" && item.fields?.next_due ? { offer: "book_vet" } : {};
}

/** The day one repeat after `day`. */
function afterOne(day, repeat) {
  const months = REPEAT_MONTHS[repeat];
  return months ? addMonths(day, months) : addDays(day, repeat === "daily" ? 1 : repeat === "weekly" ? 7 : 14);
}

function suggestionFor(item, ctx) {
  const { type, fields } = item;
  const recurring = fields.repeat && fields.repeat !== "once" ? fields.repeat : null;

  if (type === "medication") {
    // Medication reminders come only from what the owner said; there is no "typical" dosing here.
    if (!fields.name || (!recurring && !fields.times)) return null;
    const repeat = recurring ?? "daily";
    if (!MEDICATION_REPEATS.includes(repeat)) return null;
    // A course that has already ended needs no reminder.
    if (fields.end_date && fields.end_date < ctx.today) return null;
    return {
      basis: "owner_said",
      fields: {
        title: fields.name,
        care_type: "medication",
        next_due: fields.start_date && fields.start_date > ctx.today ? fields.start_date : ctx.today,
        repeat,
        ...(fields.times ? { times: fields.times } : {}),
        ...(fields.end_date ? { end_date: fields.end_date } : {}),
      },
    };
  }

  if (type !== "vaccination" && type !== "preventive_treatment") return null;
  const kind = type === "vaccination" ? "vaccine" : "preventive";
  const name = type === "vaccination" ? fields.name : fields.product_name;
  if (!name) return null;
  const given = type === "vaccination" ? fields.date_given : fields.last_given;
  const stated = fields.next_due ?? (type === "vaccination" ? fields.expires_on : undefined);
  const typical = typicalIntervalMonths({ species: ctx.species, kind, name, ageMonths: ctx.ageMonths });
  const careType =
    type === "vaccination" ? "vaccine" : PREVENTIVE_CARE[familyFor("preventive", name)] ?? fields.treatment_type ?? "other";

  const basis = recurring || stated ? "owner_said" : "typical";
  // The owner said WHEN ("volver a dar dentro de 6 meses") but not how often: one reminder on that day ("Única vez"); the
  // card offers the repeats.
  const repeat = recurring ?? (stated ? "once" : typical ? MONTHS_REPEAT[typical] : null);
  if (!repeat) return null;
  if (basis === "typical" && !given) return null;
  // A repeating reminder rings backwards from its date too, so a date more than one repeat away cannot be offered:
  // the record keeps it (expires_on / next_due) and no reminder is suggested.
  if (stated && repeat !== "once" && stated > afterOne(ctx.today, repeat)) return null;

  let nextDue = stated;
  if (!nextDue && given) {
    nextDue = afterOne(given, repeat);
  }
  return {
    basis,
    ...(nextDue && nextDue < ctx.today ? { overdueSince: nextDue } : {}),
    fields: { title: name, care_type: careType, ...(nextDue && nextDue >= ctx.today ? { next_due: nextDue } : {}), repeat },
  };
}

/**
 * Several "General" (wellness) notes about the same pet on the same day ("no está de buen humor, está cansado") are ONE
 * entry with the notes together, not a card each. Food, walks and the rest keep their own items. Changes `built` in place.
 */
function mergeGeneralLogs(built) {
  const keep = new Map();
  for (let i = 0; i < built.length; i += 1) {
    const { item } = built[i];
    if (item.type !== "health_log" || item.fields.log_kind !== "wellness" || item.fields.end_date || item.missing.includes("pet")) continue;
    const key = `${item.pet_id}|${item.fields.date ?? ""}`;
    const first = keep.get(key);
    if (!first) {
      keep.set(key, built[i]);
      continue;
    }
    const target = first.item;
    const notes = [target.fields.notes, item.fields.notes].filter(Boolean);
    if (notes.length) target.fields.notes = [...new Set(notes)].join(". ").slice(0, MAX_LONG);
    if (item.fields.usual === "changed") target.fields.usual = "changed";
    target.source_quote = [target.source_quote, item.source_quote].filter(Boolean).join(" … ").slice(0, MAX_LONG);
    if (CONFIDENCE.indexOf(item.confidence) > CONFIDENCE.indexOf(target.confidence)) target.confidence = item.confidence;
    built.splice(i, 1);
    i -= 1;
  }
}

/**
 * The pet an item is about, from the name the model wrote. Only pets the server checked are in `pets`; with one pet, every
 * item is about it whatever the model wrote. Matching ignores case and accents. null = cannot tell (the owner is asked).
 */
export function matchPet(name, pets) {
  if (!Array.isArray(pets) || pets.length === 0) return null;
  if (pets.length === 1) return pets[0];
  const wanted = normalizeName(name);
  if (!wanted) return null;
  const exact = pets.filter((p) => normalizeName(p.name) === wanted);
  if (exact.length === 1) return exact[0];
  // "Mango" for a pet listed as "Mango Jr": a unique first-word match only.
  const first = pets.filter((p) => normalizeName(p.name).split(" ")[0] === wanted.split(" ")[0]);
  return exact.length === 0 && first.length === 1 ? first[0] : null;
}

/** The pets in a context: ctx.pets, or the single pet the older one-pet context describes. */
function petsOf(ctx) {
  if (Array.isArray(ctx.pets) && ctx.pets.length) return ctx.pets;
  return [{ id: ctx.petId ?? null, name: "", species: ctx.species, birthday: ctx.birthday, ageMonths: ctx.ageMonths }];
}

/**
 * buildProposal(raw, ctx) → { items, questions, invalid }.
 *   ctx: { text, locale, today, pets: [{ id, name, species?, birthday?, ageMonths? }] }
 *        (or the one-pet form { petId?, birthday?, species?, ageMonths? })
 *   Every item carries pet_id: the checked pet it is about, or null when the owner has to say (then "pet" is missing).
 *   invalid: true when the model's answer was not usable at all (no list, or a list with nothing valid in it).
 */
export function buildProposal(raw, ctx) {
  const list = raw && typeof raw === "object" && Array.isArray(raw.items) ? raw.items : null;
  if (!list) return { items: [], questions: [], invalid: true };
  const pets = petsOf(ctx);

  const built = list
    .slice(0, MAX_ITEMS)
    .map((entry) => {
      const pet = matchPet(entry?.pet, pets);
      // Dates, typical intervals and suggestions use THIS pet's birthday, species and age; unknown pet = none of them.
      const petCtx = {
        ...ctx,
        species: pet?.species ?? null,
        birthday: pet?.birthday ?? null,
        ageMonths: pet?.ageMonths ?? null,
        gender: pet?.gender ?? null,
      };
      const one = buildItem(entry, petCtx);
      if (!one) return null;
      one.item.pet_id = pet?.id ?? null;
      if (!pet && one.item.type !== "unsupported") one.item.missing = ["pet", ...one.item.missing];
      one.petCtx = petCtx;
      one.petKnown = !!pet;
      return one;
    })
    .filter(Boolean);
  mergeGeneralLogs(built);
  // A reminder the owner asked for on its own replaces the suggestion about the same kind of care.
  const askedFor = new Set(built.filter((b) => b.item.type === "reminder").map((b) => CARE_GROUP[b.item.fields.care_type]));

  const items = [];
  const questions = [];
  const ask = (itemId, field, text) => {
    if (!text || questions.some((q) => q.item_id === itemId && q.field === field)) return;
    questions.push({ item_id: itemId, field, text });
  };

  built.forEach(({ item, extra = {}, badDates = [], modelQuestion = null, petCtx, petKnown }, index) => {
    const id = `i${index + 1}`;
    const suggestion = askedFor.has(item.type) || !petKnown ? null : suggestionFor(item, petCtx);
    for (const key of SUGGESTION_ONLY[item.type] || []) delete item.fields[key];
    items.push({
      id,
      ...item,
      ...extra,
      ...bookVetOffer(item),
    });

    for (const key of badDates) ask(id, key, badDateQuestion(ctx.locale));
    if (modelQuestion) ask(id, modelQuestion.field, modelQuestion.text);
    for (const key of item.missing) ask(id, key, missingQuestion(ctx.locale, item.type, key));

    if (!suggestion) return;
    const suggestionId = `${id}-s`;
    const missing = requiredFields("reminder", suggestion.fields).filter((key) => suggestion.fields[key] === undefined);
    items.push({
      id: suggestionId,
      type: "reminder",
      pet_id: item.pet_id,
      fields: suggestion.fields,
      source_quote: item.source_quote,
      confidence: suggestion.basis === "typical" ? "medium" : item.confidence,
      missing,
      suggested: true,
      basis: suggestion.basis,
      linked_to: id,
      ...(suggestion.basis === "typical" ? { hint: typicalHint(ctx.locale) } : {}),
      ...bookVetOffer({ type: "reminder", fields: suggestion.fields }),
    });
    if (suggestion.overdueSince) ask(suggestionId, "next_due", overdueQuestion(ctx.locale, suggestion.overdueSince));
    for (const key of missing) ask(suggestionId, key, missingQuestion(ctx.locale, "reminder", key));
  });

  return { items, questions: questions.slice(0, MAX_QUESTIONS), invalid: list.length > 0 && items.length === 0 };
}
