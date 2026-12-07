// The Argentina vaccine & check checklist shown in onboarding's Health quick-setup (and in Tracking → Vaccines when
// Health was not picked). STATIC, VERSIONED CONTENT, not a database record: bump the version when the list or its
// intervals change. Copy lives in the locale files under onboardingSetup.health.items.<id>.
//
// Sources (researched 2026-12): only rabies is LEGALLY required in Argentina (Ley Nacional N° 22.953, dogs and cats
// over 3 months, SENASA). Everything else is standard vet-recommended practice, NOT law, and the UI must say so.
//
// Each item maps onto the EXISTING Reminders & Routines model:
//   kind "medical"  → one item of a Medical Care routine (medicalCareItems[], type = subtype)
//   kind "wellness" → one item of a Wellness Check routine (checkType "general")
// `cadence` is a ROUTINE_FREQUENCY value the reminder generator already understands; `months` is the same interval
// used to work out the next due date from an "already done" date.

import { normalizeSpecies, speciesCan } from "@/constants/species";

export const HEALTH_CHECKLIST_VERSION = "ar-2026-12";

export const HEALTH_CHECKLIST = [
  { id: "rabies", kind: "medical", subtype: "vaccine", legal: true, cadence: "yearly", months: 12, puppyNote: true },
  { id: "core_combo", kind: "medical", subtype: "vaccine", legal: false, cadence: "yearly", months: 12, puppyNote: true },
  { id: "deworming", kind: "medical", subtype: "deworming", legal: false, cadence: "every_3_months", months: 3 },
  { id: "flea_tick", kind: "medical", subtype: "flea_tick", legal: false, cadence: "monthly", months: 1 },
  { id: "checkup", kind: "wellness", checkType: "general", legal: false, cadence: "yearly", months: 12 },
];

// The vaccine-only subset offered by Tracking → Vaccines when the owner did not pick Health.
export const VACCINE_ITEM_IDS = ["rabies", "core_combo"];

// "Puppy" for the checklist's inline dose note: under ~6 months by the dog's known age.
export const PUPPY_MONTHS = 6;

// Which checklist items fit a species (0177). Dogs and cats get the whole list (rabies is required by law for both;
// the cat copy names the feline core vaccine). Every other species gets only what is not dog/cat-specific: deworming,
// the yearly checkup, and flea & tick where that applies. No vaccine is suggested for them: owners add one as needed.
export function checklistIdsFor(species, ids) {
  const key = normalizeSpecies(species);
  if (key === "dog" || key === "cat") return ids;
  return ids.filter(
    (id) => id === "deworming" || id === "checkup" || (id === "flea_tick" && speciesCan(key, "flea_tick")),
  );
}
