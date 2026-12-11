// Guided Quick add, made personal: greet the person and the pet by name, say what PawPi already has on file (e.g. what the
// owner filled in before sharing the pet with a code), ask only what is missing, re-ask a vaccine or preventive that is
// overdue, and offer a one-tap reminder for a due date that has none. Pure, so the plan is tested without the screen.
// `known` comes from GET /api/smart-entry/known ({ topic: { known, last, due, reminder, … } }); null means "nothing known".

import { defaultItemFor } from "@/components/Health/Reminders/MedicalCareRoutineModal";

// Topics that are doses with a due date, and the Medical Care reminder type each one becomes.
export const DOSE_CARE_TYPE = Object.freeze({ rabies: "vaccine", core_vaccine: "vaccine", deworming: "deworming", flea_tick: "flea_tick" });
// How often a suggested reminder repeats (the usual schedule; the owner can change it in Health → Reminders).
const REPEAT = Object.freeze({ rabies: "yearly", core_vaccine: "yearly", deworming: "every_3_months", flea_tick: "monthly" });

/** "Augusto" from "Augusto Traversa"; null for a blank name or an e-mail address used as a name. */
export function firstNameOf(name) {
  if (typeof name !== "string") return null;
  const first = name.trim().split(/\s+/)[0] || "";
  if (!first || first.includes("@")) return null;
  return first.slice(0, 30);
}

/**
 * topics: the guided topics for this pet, in order (guidedTopicsFor). today: "YYYY-MM-DD".
 * @returns {{ known: { topic, facts }[], ask: string[], overdue: string[], remind: { topic, due }[] }}
 *   known — what is on file, in topic order; ask — the questions still to ask (missing, then the overdue ones re-asked in
 *   place); overdue — topics whose due date has passed; remind — dated doses with no reminder yet.
 */
export function planCatchUp(topics, known, today) {
  const plan = { known: [], ask: [], overdue: [], remind: [] };
  for (const topic of topics) {
    const facts = known?.[topic];
    if (!facts?.known) {
      plan.ask.push(topic);
      continue;
    }
    plan.known.push({ topic, facts });
    if (!DOSE_CARE_TYPE[topic] || !facts.due) continue;
    if (facts.due < today) {
      plan.overdue.push(topic);
      plan.ask.push(topic);
    } else if (!facts.reminder) {
      plan.remind.push({ topic, due: facts.due });
    }
  }
  return plan;
}

/** The Medical Care routine for a one-tap "remind me" on a known due date (same shape the Reminders editor saves). */
export function reminderRoutine(petId, topic, due, title) {
  return {
    type: "medical_care",
    petId,
    isActive: true,
    medicalCareItems: [
      {
        ...defaultItemFor(DOSE_CARE_TYPE[topic]),
        name: title,
        frequency: REPEAT[topic],
        repeatInterval: REPEAT[topic],
        nextDue: due,
        reminderTiming: DOSE_CARE_TYPE[topic] === "vaccine" ? "1w" : "on_due",
      },
    ],
    title: "Medical Care",
    description: "1 care item",
    notificationEnabled: true,
  };
}
