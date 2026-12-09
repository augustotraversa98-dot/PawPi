// availabilityQuery — understands a typed business search like
//   "vets with appointments free next Saturday near me"
//   "peluquería con turno libre el sábado a la mañana cerca"
//   "walker free Monday at 9am near me" / "paseador libre el lunes a las 9"
// and turns it into the Services "Free on…" filter: { date, to, part, time, category, nearMe }.
// Spoken searches (voice in the Services search bar) arrive here as text too: see utils/searchIntent.js.
//
// Pure and offline on purpose: it runs on every search submit, costs nothing, and works without a
// network round-trip or an AI call. EN + ES. Dates resolve in the DEVICE's local calendar (the user's
// "Saturday"); the server then reads each provider's slots in the provider's own zone.
//
// Returns null unless the text names a DAY or a CLOCK TIME and also asks for a business or a free slot,
// or asks for a FREE slot of a named business type without a day ("walkers with free appointments" =
// the next 7 days) — so a plain name search ("Saturday Bakery") keeps working as before.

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
  ["afternoon", ["in the afternoon", "this afternoon", "esta tarde", "afternoon", "por la tarde", "a la tarde", "en la tarde", "de la tarde", "de tarde", "tarde"]],
  ["evening", ["in the evening", "this evening", "esta noche", "evening", "tonight", "after work", "por la noche", "a la noche", "en la noche", "de la noche", "de noche", "noche"]],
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

// Number words a speech recognizer may write instead of digits ("at nine", "a las nueve").
const HOUR_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
};
const HOUR_TOKEN = `(\\d{1,2}|${Object.keys(HOUR_WORDS).join("|")})`;
const TIME_PREFIX = "(at|around|by|from|a las|a la|alas|sobre las|tipo|como a las|desde las)";
const TIME_SUFFIX = "(am|pm|a m|p m|hs|hrs|h|horas|o clock|oclock|en punto|y media|and a half|thirty)";
// [prefix] hour [minutes] [suffix] — at least a prefix, a suffix or minutes, so "5 km" is never a time.
const timeRe = () =>
  new RegExp(` (?:${TIME_PREFIX} )?${HOUR_TOKEN}(?: ([0-5]\\d))?(?: ?${TIME_SUFFIX})?(?= )`, "g");

/**
 * Take a clock time out of normalized text. `part` (already read) says whether "9" means 9 or 21.
 * Returns { time: 'HH:MM', rest } or null.
 */
function takeTime(text, part) {
  const noon = take(text, ["noon", "midday", "mediodia", "al mediodia", "at noon"]);
  if (noon[0]) return { time: "12:00", rest: noon[1] };
  // The first number that reads as a time: "2 dogs on Saturday at 9" skips the 2.
  for (const m of text.matchAll(timeRe())) {
    const found = readTime(m, part);
    if (found) return { time: found, rest: text.replace(m[0], " ") };
  }
  return null;
}

function readTime([, prefix, hourRaw, minRaw, suffix], part) {
  if (!prefix && !suffix && !minRaw) return null;
  // A number word on its own ("one vet", "once") is not a time: it needs a prefix ("at one", "a las once").
  if (!prefix && HOUR_WORDS[hourRaw] !== undefined) return null;
  let h = HOUR_WORDS[hourRaw] ?? Number(hourRaw);
  let min = minRaw ? Number(minRaw) : 0;
  if (suffix === "y media" || suffix === "and a half" || suffix === "thirty") min = 30;
  if (!Number.isInteger(h) || h > 23) return null;
  const pm = suffix === "pm" || suffix === "p m";
  const am = suffix === "am" || suffix === "a m";
  if (pm && h < 12) h += 12;
  else if (am && h === 12) h = 0;
  else if (!am && !pm && h < 12) {
    if (part === "afternoon" || part === "evening") h += 12;
    // Nobody books a walker at 3 a.m.: a bare 1-7 is the afternoon.
    else if (part === "any" && h >= 1 && h <= 7) h += 12;
  }
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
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
 * @param {string} text   what the user typed or said
 * @param {Date}   [now]  the device's current time
 * @returns {null | { date: string, to: string|null, part: 'any'|'morning'|'afternoon'|'evening',
 *                    time: string|null, category: string|null, nearMe: boolean }}
 *   time: 'HH:MM' for "at 9am" (the server keeps slots starting in that hour, provider-local).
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
      if (/^(this |esta |tonight)/.test(found)) break;
      // "9 de la mañana" / "9 in the morning": the number before it is a clock time, keep it as one.
      const afterHour = new RegExp(` (\\d{1,2}(?: [0-5]\\d)?) ${escapeRe(found)} `);
      t = afterHour.test(t) ? t.replace(afterHour, " $1 hs ") : rest;
      break;
    }
  }

  // Clock time before the day, so "a las 9" never reads as anything else.
  const clock = takeTime(t, part);
  if (clock) t = clock.rest;

  let day = takeDay(t, now);
  if (day) t = day.rest;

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

  if (!day) {
    if (clock) {
      // "walker at 9am": today, or tomorrow when that hour has already gone by.
      const [h, m] = clock.time.split(":").map(Number);
      const passed = now.getHours() * 60 + now.getMinutes() >= h * 60 + m;
      day = { from: addLocalDays(now, passed ? 1 : 0), to: null };
    } else if (availability && category) {
      // "walkers with free appointments" and no day: the coming week.
      day = { from: addLocalDays(now, 0), to: addLocalDays(now, 6) };
    } else {
      return null;
    }
  }
  const [near] = take(t, NEAR_WORDS);

  return {
    date: localDateStr(day.from),
    to: day.to ? localDateStr(day.to) : null,
    part,
    time: clock ? clock.time : null,
    category,
    nearMe: Boolean(near),
  };
}
