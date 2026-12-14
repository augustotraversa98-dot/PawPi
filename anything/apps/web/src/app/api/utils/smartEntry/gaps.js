// WHICH GAP PAWPI RAISES FIRST. The opening used to hand the model the whole file and leave the choice to it, so two
// owners with the same pet got openings that led with different things, and a vaccine that was overdue could come
// second to a missing walk routine. This module decides the order here, in writing, from the pet's own file and age —
// the model is then told which gap to lead with, and only writes the words (Tats, 2026-12-14: "smarter per pet,
// better at asking").
//
// PURE: topics in, an ordered list out. Reads nothing, writes nothing, calls no model.

import { daysBetween } from "./dates";

// The order when nothing else decides it: what a vet asks for first, then what every dose depends on, then routine.
// Allergies, conditions and medications are NOT here — "nothing on file" for an allergy is the normal answer for a
// healthy pet, so leading with it would ask an owner to prove a negative.
export const GAP_ORDER = Object.freeze(["rabies", "core_vaccine", "weight", "deworming", "flea_tick", "food", "walks"]);

// Under this age a pet is still on its first course: the core series and worming come before anything else.
export const YOUNG_MONTHS = 12;
const YOUNG_ORDER = Object.freeze(["core_vaccine", "rabies", "deworming", "weight", "flea_tick", "food", "walks"]);

/** The pet's age in months from its file, or null when the file does not say. */
export function monthsOld(pet, today) {
  const birthday = typeof pet?.birthday === "string" ? pet.birthday.slice(0, 10) : null;
  if (birthday && /^\d{4}-\d{2}-\d{2}$/.test(birthday)) {
    const months = Math.floor(daysBetween(birthday, today) / 30.44);
    if (months >= 0) return months;
  }
  const est = Number(pet?.age_estimate_months);
  if (Number.isFinite(est) && est > 0) return Math.floor(est);
  const years = Number(pet?.age_years);
  if (Number.isFinite(years) && years > 0) return Math.floor(years * 12);
  return null;
}

/**
 * The gaps in one pet's file, most important first.
 * @returns {Array<{ topic: string, why: "overdue"|"missing", due?: string }>}
 *
 * A due date that has already passed beats everything absent: the owner has the record, the dose is late, and that is
 * the one thing a vet would raise. Among overdue, the longest overdue first; among absent, the order above.
 */
export function rankGaps({ pet, topics, today }) {
  const order = (monthsOld(pet, today) ?? Infinity) < YOUNG_MONTHS ? YOUNG_ORDER : GAP_ORDER;
  const overdue = [];
  const missing = [];
  for (const topic of order) {
    const fact = topics?.[topic];
    if (!fact) continue;
    if (!fact.known) {
      missing.push({ topic, why: "missing" });
      continue;
    }
    const due = typeof fact.due === "string" ? fact.due : null;
    if (due && daysBetween(today, due) < 0) overdue.push({ topic, why: "overdue", due, late: -daysBetween(today, due) });
  }
  overdue.sort((a, b) => b.late - a.late);
  return [...overdue.map(({ late, ...rest }) => rest), ...missing];
}

/** The one line the prompt carries: which gap to lead the opening with, or null when the file has no gap. */
export function leadGapLine(gaps, labels) {
  const first = gaps?.[0];
  const label = first && labels?.[first.topic];
  if (!label) return null;
  return first.why === "overdue"
    ? `Lead the opening with this, and nothing else: ${label} is OVERDUE (was due ${first.due}). Say it is late, and offer the reminder.`
    : `Lead the opening with this, and nothing else: ${label} — nothing on file. Recommend starting there, and offer the reminder.`;
}
