// Next steps after PawPi reads a vet document: what to offer under each proposed record on the review sheet.
//
//   • A vaccine that is still valid → "Remind me before it's due" (on by default). Saved with the record, as a Medical Care
//     reminder that rings a week before the expiry date, the same item the manual reminder screen and Quick add create.
//   • A vaccine that has already expired → "Find a vet" (opens the vet search).
//   • A medication whose frequency is clear ("twice a day", "cada 12 horas") → "Remind me to give it" (on by default),
//     saved as a daily dose reminder at the usual times. The owner can change the times later in Reminders.
//
// Plain functions only: nothing here saves. The review sheet calls addRoutine with what these build.

import { defaultItemFor } from "@/components/Health/Reminders/MedicalCareRoutineModal";
import { firstRingDay, shiftDay } from "@/utils/smartEntry/review";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** { kind: "remind", date } | { kind: "expired", date } | null, for a proposed vaccination. */
export function vaccineStep(values, today) {
  const date = String(values?.expiresOn ?? "").trim();
  if (!ISO_DAY.test(date) || !String(values?.name ?? "").trim()) return null;
  return date >= today ? { kind: "remind", date } : { kind: "expired", date };
}

// Spoken and written frequencies in EN + ES → the dose times of one day.
const TIMES_BY_FREQUENCY = [
  [/\b(three times|3 ?x|tid|t\.i\.d|every 8 ?h|tres veces|cada 8 ?h)/, ["08:00", "14:00", "20:00"]],
  [/\b(twice|two times|2 ?x|bid|b\.i\.d|every 12 ?h|dos veces|cada 12 ?h)/, ["09:00", "21:00"]],
  [/\b(once (a|per) day|once daily|1 ?x|daily|every day|every 24 ?h|sid|s\.i\.d|una vez (al|por) d[ií]a|diari[oa]|cada 24 ?h|todos los d[ií]as)/, ["09:00"]],
];

/** The daily dose times a medication's frequency clearly means, or null when it is not a plain daily schedule. */
export function medicationTimes(frequency) {
  const text = String(frequency ?? "").toLowerCase();
  if (!text.trim()) return null;
  for (const [pattern, times] of TIMES_BY_FREQUENCY) {
    if (pattern.test(text)) return times;
  }
  return null;
}

/** { kind: "remind", times } | null, for a proposed medication. */
export function medicationStep(values) {
  if (!String(values?.name ?? "").trim()) return null;
  const times = medicationTimes(values?.frequency);
  return times ? { kind: "remind", times } : null;
}

/** The step to offer under a proposed record, by its group. */
export function nextStepFor(groupKey, values, today) {
  if (groupKey === "vaccinations") return vaccineStep(values, today);
  if (groupKey === "medications") return medicationStep(values);
  return null;
}

function medicalCareRoutine(petId, item) {
  return {
    type: "medical_care",
    petId,
    isActive: true,
    medicalCareItems: [item],
    title: "Medical Care",
    description: "1 care item",
    notificationEnabled: true,
  };
}

/** The reminder routine for an accepted step, or null. `values` are the record as the owner left it. */
export function reminderRoutine(groupKey, values, { petId, today, now = new Date() }) {
  const step = nextStepFor(groupKey, values, today);
  if (step?.kind !== "remind") return null;
  const name = String(values.name).trim();
  if (groupKey === "vaccinations") {
    return medicalCareRoutine(petId, {
      ...defaultItemFor("vaccine"),
      name,
      frequency: "one_time",
      repeatInterval: "one_time",
      nextDue: step.date,
      lastGiven: ISO_DAY.test(String(values.dateGiven ?? "")) ? values.dateGiven : "",
      vetClinic: String(values.clinicName ?? "").trim(),
      // A week ahead while that moment is still to come; otherwise on the day (a past alarm would never ring).
      reminderTiming: shiftDay(step.date, 0, -7) >= firstRingDay(now) ? "1w" : "on_due",
    });
  }
  const start = ISO_DAY.test(String(values.startDate ?? "")) && values.startDate > today ? values.startDate : today;
  return medicalCareRoutine(petId, {
    ...defaultItemFor("medication"),
    name,
    dose: String(values.dose ?? "").trim(),
    frequency: "daily",
    times: step.times,
    startDate: start,
    endDate: "",
  });
}
