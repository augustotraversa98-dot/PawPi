// Reminders & routines list, grouped by category (TestFlight 1.0.7): one collapsible section per kind of care, so a
// dog with many medicines, vaccines and checks is not one long list. Legacy types join the category that replaced
// them (a legacy "Medication" or "Vaccine" routine sits under Medical Care, a "Weight check" under Wellness Check).
import { ROUTINE_TYPE_CONFIG } from "@/data/routinesData";

// Section order = the order the "+" type picker offers (non-legacy types, as declared).
const CATEGORY_ORDER = Object.keys(ROUTINE_TYPE_CONFIG).filter((type) => !ROUTINE_TYPE_CONFIG[type].legacy);

export const categoryOf = (type) => ROUTINE_TYPE_CONFIG[type]?.newType || type;

/** → [{ category, routines }] in picker order; an unknown type gets its own section at the end. */
export function groupRoutinesByCategory(routines) {
  const byCategory = new Map();
  for (const routine of routines) {
    const category = categoryOf(routine.type);
    if (!byCategory.has(category)) byCategory.set(category, []);
    byCategory.get(category).push(routine);
  }
  const rank = (category) => {
    const i = CATEGORY_ORDER.indexOf(category);
    return i === -1 ? CATEGORY_ORDER.length : i;
  };
  return [...byCategory.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([category, list]) => ({ category, routines: activeFirst(list) }));
}

// ---------------------------------------------------------------------------------------------------------------
// Past routines (Tats, 2026-12-10): a routine that is OVER leaves the active list and sits at the bottom under
// "Past routines", so a finished antibiotic course or last month's vet visit does not keep cluttering the list.
// "Over" is only ever read from a date the person set, never guessed:
//   - a routine with an end date (legacy Medication) whose end date is before today;
//   - a Medical Care routine whose every item has an end date before today (a course still running, or an item
//     with no end date, keeps the whole routine active);
//   - a vet appointment whose date is before today.
// The end date itself is the last day of the course (its doses still remind that day), so it is "over" the day after.
// Nothing is written or deleted: the routine is the same row, still editable (extend the end date and it comes back).

// "YYYY-MM-DD" (or an ISO timestamp, read as its calendar day like the reminder generator does) → "YYYY-MM-DD" | null.
function dayKey(value) {
  if (typeof value !== "string") return null;
  const m = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/.exec(value.trim());
  return m ? m[1] : null;
}

const endedBefore = (value, today) => {
  const day = dayKey(value);
  return day !== null && day < today;
};

/** True when the routine's own dates say it is finished. `today` is the local "YYYY-MM-DD". */
export function isRoutineFinished(routine, today) {
  if (!routine || typeof routine !== "object") return false;
  if (routine.type === "vet_appointment") return endedBefore(routine.date, today);
  if (endedBefore(routine.endDate, today)) return true;
  const items = Array.isArray(routine.medicalCareItems)
    ? routine.medicalCareItems.filter((item) => item && typeof item === "object")
    : [];
  return items.length > 0 && items.every((item) => endedBefore(item.endDate, today));
}

/** → { current, past }: routines still running, and the finished ones (most recently finished first). */
export function splitPastRoutines(routines, today) {
  const current = [];
  const past = [];
  for (const routine of routines) (isRoutineFinished(routine, today) ? past : current).push(routine);
  const finishedOn = (r) =>
    dayKey(r.type === "vet_appointment" ? r.date : r.endDate) ||
    (Array.isArray(r.medicalCareItems) ? r.medicalCareItems.map((i) => dayKey(i?.endDate) || "").sort().pop() : "") ||
    "";
  past.sort((a, b) => (finishedOn(b) > finishedOn(a) ? 1 : finishedOn(b) < finishedOn(a) ? -1 : 0));
  return { current, past };
}

/** Inside a category, active routines first, then paused ones; each keeps its original order. */
export function activeFirst(routines) {
  return [...routines.filter((r) => r.isActive !== false), ...routines.filter((r) => r.isActive === false)];
}
