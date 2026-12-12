// How often a medicine is given, in the owner's words → the dose times of one day. Deterministic: it fills what the
// model left out ("cada 12 horas" with no repeat or times), so a medication said with a frequency always gets its reminder.
//   • "every N hours" / "cada N horas" / "q12h" / "c/8hs" / "12/12": N evenly spaced doses a day (N divides 24, 4h or more).
//   • "N times a day" / "N veces al día" / "twice" / "BID": the usual daytime spread.
// The same table lives in the app (mobile src/utils/documentNextSteps.js); the fixtures in both tests must match.

const NUMBER_WORDS = {
  one: 1, una: 1, uno: 1, un: 1, two: 2, dos: 2, three: 3, tres: 3, four: 4, cuatro: 4, six: 6, seis: 6, eight: 8, ocho: 8,
  twelve: 12, doce: 12, "twenty four": 24, "twenty-four": 24, veinticuatro: 24,
};
const NUMBER = `(\\d{1,2}|${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join("|")})`;
const toNumber = (word) => (/^\d+$/.test(word) ? Number(word) : NUMBER_WORDS[word]);

// Doses every N hours, the first at this hour (once a day keeps the usual 09:00; twice is 08:00 and 20:00; 8h, 6h and
// 4h start early enough for the doses to stay evenly spaced across midnight).
const INTERVAL_START = { 24: 9, 12: 8, 8: 6, 6: 6, 4: 8 };
const TIMES_PER_DAY = { 1: ["09:00"], 2: ["08:00", "20:00"], 3: ["08:00", "14:00", "20:00"], 4: ["08:00", "12:00", "16:00", "20:00"] };
const pad = (h) => `${String(h % 24).padStart(2, "0")}:00`;

function everyHours(hours) {
  const start = INTERVAL_START[hours];
  if (start === undefined) return null;
  return Array.from({ length: 24 / hours }, (_, i) => pad(start + i * hours)).sort();
}

const INTERVAL_PATTERNS = [
  new RegExp(`\\b(?:every|cada|c/)\\s*${NUMBER}\\s*(?:h|hs|hr|hrs|hours?|horas?)\\b`),
  new RegExp(`\\bq\\s*${NUMBER}\\s*h\\b`),
  // "12/12 hs", or "12/12" as the whole frequency (as vets write it); never a date inside a sentence ("el 12/12").
  new RegExp(`\\b${NUMBER}\\s*/\\s*${NUMBER}\\s*(?:h|hs|hrs?|horas?|hours?)\\b`),
  new RegExp(`^${NUMBER}\\s*/\\s*${NUMBER}$`),
];
// "2 veces al día", "2x"; never "dos veces por semana" (not a daily schedule).
const TIMES_PATTERN = new RegExp(`\\b${NUMBER}\\s*(?:x|times|veces|vez)\\b(?!\\s*(?:(?:a|al|por|per|la|each|cada)\\s+)*(?:semana|week|mes|month))`);
const FIXED = [
  [/\b(twice|bid|b\.i\.d)\b/, 2],
  [/\b(tid|t\.i\.d)\b/, 3],
  [/\b(qid|q\.i\.d)\b/, 4],
  [/\b(once (a|per) day|once daily|daily|every day|sid|s\.i\.d|diari[oa]|todos los d[ií]as|al d[ií]a)\b/, 1],
];

/** The daily dose times a medication's frequency clearly means, or null when it is not a plain daily schedule. */
export function medicationTimes(frequency) {
  const text = String(frequency ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  for (const pattern of INTERVAL_PATTERNS) {
    const match = text.match(pattern);
    if (!match) continue;
    // "12/12" (cada 12 horas, as vets write it): both numbers say the same thing.
    if (match[2] !== undefined && toNumber(match[1]) !== toNumber(match[2])) continue;
    return everyHours(toNumber(match[1]));
  }
  // Weekly, monthly or every other day is not a daily dose schedule ("twice a week", "día por medio").
  if (/\b(semanas?|semanal(es)?|weeks?|weekly|mes(es)?|mensual(es)?|months?|monthly|other day|por medio)\b/.test(text)) return null;
  const times = text.match(TIMES_PATTERN);
  if (times) return TIMES_PER_DAY[toNumber(times[1])] ?? null;
  for (const [pattern, count] of FIXED) {
    if (pattern.test(text)) return TIMES_PER_DAY[count];
  }
  return null;
}

// "por 7 días", "durante 10 dias", "for 5 days", "x 7 días": the length of a course, in days.
const COURSE = new RegExp(`\\b(?:por|durante|for|x)\\s+${NUMBER}\\s*(?:d|dias?|days?)\\b`);
const COURSE_WEEKS = new RegExp(`\\b(?:por|durante|for|x)\\s+(?:una|un|one|a|1)\\s*(?:semana|week)\\b`);

/** The course length in days the text clearly says, or null. */
export function courseDays(text) {
  const plain = String(text ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
  const days = plain.match(COURSE);
  if (days) return toNumber(days[1]) ?? null;
  return COURSE_WEEKS.test(plain) ? 7 : null;
}
