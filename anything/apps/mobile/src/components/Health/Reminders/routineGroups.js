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
    .map(([category, list]) => ({ category, routines: list }));
}
