// availabilityQuery — understands a typed business search like
//   "vets with appointments free next Saturday near me"
//   "peluquería con turno libre el sábado a la mañana cerca"
// and turns it into the Services "Free on…" filter: { date, to, part, category, nearMe }.
//
// Pure and offline on purpose: it runs on every search submit, costs nothing, and works without a
// network round-trip or an AI call. EN + ES. Dates resolve in the DEVICE's local calendar (the user's
// "Saturday"); the server then reads each provider's slots in the provider's own zone.
//
// Returns null unless the text names a DAY and also asks for a business or a free slot — so a plain
// name search ("Saturday Vet Clinic" still matches by name only when it carries no availability ask)
// keeps working as before.

const WEEKDAYS = [
  // [JS getDay() index, words]
  [1, ["monday", "mon", "lunes"]],
  [2, ["tuesday", "tue", "tues", "martes"]],
  [3, ["wednesday", "wed", "miercoles"]],
  [4, ["thursday", "thu", "thur", "thurs", "jueves"]],
  [5, ["friday", "fri", "viernes"]],
  [6, ["saturday", "sat", "sabado"]],
  [0, ["sunday", "sun", "domingo"]],
];

// Category keys of the Services taxonomy (constants/servicesCategories.js).
const CATEGORY_WORDS = [
  ["telehealth", ["telehealth", "telemedicine", "teleconsulta", "telemedicina", "online vet", "vet online", "video vet"]],
  ["vet", ["vet", "vets", "veterinarian", "veterinarians", "veterinary", "veterinario", "veterinarios", "veterinaria", "veterinarias", "clinic", "clinics", "clinica", "clinicas"]],
  ["grooming", ["groomer", "groomers", "grooming", "peluqueria", "peluquerias", "peluquero", "peluqueros", "bath", "bano", "estetica"]],
  ["walking", ["walker", "walkers", "dog walker", "dog walkers", "paseador", "paseadores", "paseo"]],
  ["daycare", ["daycare", "day care", "guarderia", "guarderias"]],
  ["sitting", ["sitter", "sitters", "pet sitter", "pet sitting", "cuidador", "cuidadores", "cuidadora"]],
  ["training", ["trainer", "trainers", "training", "adiestrador", "adiestradores", "adiestramiento", "entrenador", "entrenadores"]],
];

const AVAILABILITY_WORDS = [
  "free", "available", "availability", "open slot", "open slots", "slot", "slots", "appointment",
  "appointments", "opening", "openings", "book", "booking", "libre", "libres", "disponible",
  "disponibles", "disponibilidad", "turno", "turnos", "cita", "citas", "hueco", "lugar",
];

const NEAR_WORDS = [
  "near me", "nearby", "close to me", "close by", "around me", "near", "cerca de mi", "cerca mio",
  "cerca mia", "cerca de casa", "cercanos", "cercanas", "cercano", "cercana", "cerca",
];

const PART_WORDS = [
  ["morning", ["in the morning", "this morning", "esta manana", "morning", "por la manana", "a la manana", "en la manana", "de manana", "de la manana"]],
  ["afternoon", ["in the afternoon", "this afternoon", "esta tarde", "afternoon", "por la tarde", "a la tarde", "en la tarde", "de tarde", "tarde"]],
  ["evening", ["in the evening", "this evening", "esta noche", "evening", "tonight", "after work", "por la noche", "a la noche", "en la noche", "de noche", "noche"]],
];

/** lower-case, accents stripped, punctuation → spaces, single-spaced, padded for whole-word matching. */
export function normalizeText(text) {
  return ` ${String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9ñ]+/g, " ")
    .trim()} `;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Remove the first whole-word occurrence of any phrase (longest first); returns [found, text]. */
function take(text, phrases) {
  const sorted = [...phrases].sort((a, b) => b.length - a.length);
  for (const p of sorted) {
    const re = new RegExp(` ${escapeRe(p)} `);
    if (re.test(text)) return [p, text.replace(re, " ")];
  }
  return [null, text];
}

/** Local 'YYYY-MM-DD' of a Date (device calendar). */
export function localDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** A local Date `n` days after `d` (calendar days, DST-safe at noon). */
export function addLocalDays(d, n) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
  x.setDate(x.getDate() + n);
  return x;
}

/** Days from `now` to the next `jsDay` (0=Sun..6=Sat). strict → never today. */
function daysUntil(now, jsDay, strict) {
  const diff = (jsDay - now.getDay() + 7) % 7;
  return diff === 0 && strict ? 7 : diff;
}

/**
 * Parse a day phrase out of normalized text. Returns { from, to, rest } (local Dates) or null.
 * Order matters: "pasado mañana" before "mañana", the morning phrases are taken first by the caller.
 */
function takeDay(text, now) {
  let found;
  let rest = text;

  [found, rest] = take(rest, ["day after tomorrow", "pasado manana"]);
  if (found) return { from: addLocalDays(now, 2), to: null, rest };
  [found, rest] = take(rest, ["today", "hoy", "tonight", "this afternoon", "this evening", "this morning", "esta tarde", "esta noche", "esta manana"]);
  if (found) return { from: addLocalDays(now, 0), to: null, rest: found.startsWith("this ") || found.startsWith("esta ") || found === "tonight" ? text : rest };
  [found, rest] = take(rest, ["tomorrow", "tmrw", "manana"]);
  if (found) return { from: addLocalDays(now, 1), to: null, rest };

  [found, rest] = take(rest, ["this weekend", "next weekend", "weekend", "este fin de semana", "el fin de semana", "fin de semana", "finde", "el finde", "este finde"]);
  if (found) {
    const next = found === "next weekend";
    let toSat = daysUntil(now, 6, false);
    if (now.getDay() === 0) toSat = next ? 6 : -1; // Sunday: "this weekend" = today
    else if (next) toSat += 7;
    const from = toSat < 0 ? addLocalDays(now, 0) : addLocalDays(now, toSat);
    const to = toSat < 0 ? null : addLocalDays(now, toSat + 1);
    return { from, to, rest };
  }

  [found, rest] = take(rest, ["next week", "la semana que viene", "semana que viene", "la proxima semana", "proxima semana"]);
  if (found) {
    const toMon = daysUntil(now, 1, true);
    return { from: addLocalDays(now, toMon), to: addLocalDays(now, toMon + 6), rest };
  }
  [found, rest] = take(rest, ["this week", "esta semana"]);
  if (found) {
    const toSun = daysUntil(now, 0, false);
    return { from: addLocalDays(now, 0), to: toSun === 0 ? null : addLocalDays(now, toSun), rest };
  }

  for (const [jsDay, words] of WEEKDAYS) {
    const nextForms = words.flatMap((w) => [`next ${w}`, `${w} next week`, `proximo ${w}`, `el proximo ${w}`, `${w} que viene`, `el ${w} que viene`]);
    [found, rest] = take(text, nextForms);
    if (found) return { from: addLocalDays(now, daysUntil(now, jsDay, true)), to: null, rest };
    [found, rest] = take(text, words.flatMap((w) => [`this ${w}`, `on ${w}`, `este ${w}`, `el ${w}`, w]));
    if (found) return { from: addLocalDays(now, daysUntil(now, jsDay, false)), to: null, rest };
  }
  return null;
}

/**
 * @param {string} text   what the user typed
 * @param {Date}   [now]  the device's current time
 * @returns {null | { date: string, to: string|null, part: 'any'|'morning'|'afternoon'|'evening',
 *                    category: string|null, nearMe: boolean }}
 */
export function parseAvailabilityQuery(text, now = new Date()) {
  let t = normalizeText(text);
  if (t.trim().length < 3) return null;

  // Part of day first: "a la mañana" is MORNING, a bare "mañana" is TOMORROW. "tonight"/"esta noche"
  // also imply today (handled by takeDay, which keeps them in the text for this pass).
  let part = "any";
  for (const [key, phrases] of PART_WORDS) {
    const [found, rest] = take(t, phrases);
    if (found) {
      part = key;
      // keep "this morning/tonight/esta tarde…" for takeDay (they also mean today)
      if (!/^(this |esta |tonight)/.test(found)) t = rest;
      break;
    }
  }

  const day = takeDay(t, now);
  if (!day) return null;
  t = day.rest;

  let category = null;
  for (const [key, words] of CATEGORY_WORDS) {
    const [found, rest] = take(t, words);
    if (found) {
      category = key;
      t = rest;
      break;
    }
  }
  const [availability] = take(t, AVAILABILITY_WORDS);
  if (!category && !availability) return null;
  const [near] = take(t, NEAR_WORDS);

  return {
    date: localDateStr(day.from),
    to: day.to ? localDateStr(day.to) : null,
    part,
    category,
    nearMe: Boolean(near),
  };
}
