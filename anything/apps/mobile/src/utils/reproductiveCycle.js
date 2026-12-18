// Estrus/heat-cycle tracking — gating + phase math, shared by the Hoy card, the Registrar tile and
// the (phase-2) Historia clínica tab. No fake/mock data: with no cycle logged, callers just show
// nothing — see ReproductiveCycleCard.
//
// Species model (vet input, project thread "Design estrus cycle tracking feature"):
//   dog  proestro -> estro -> diestro -> anestro, average day counts below (bleeding onset starts it).
//   cat  no bleeding phase, seasonally polyestrous: just in_heat / between_heats.
import { normalizeSpecies } from "@/constants/species";
import { canonicalSpayNeuter } from "@/utils/healthText";

export const CYCLE_SPECIES = ["dog", "cat"];

// Average phase lengths in days, from the cycle's start_date. Only used to ESTIMATE where a cycle
// without manual phase_dates correction is: an owner or vet confirming a date always overrides this
// (see mergePhaseDates).
const DOG_PHASES = [
  { key: "proestro", days: 9 },
  { key: "estro", days: 9 },
  { key: "diestro", days: 60 },
  { key: "anestro", days: 135 }, // rest of an ~average 213-day cycle; not exact, just an estimate
];
const CAT_PHASES = [
  { key: "in_heat", days: 7 },
  { key: "between_heats", days: 14 },
];

export function phasesForSpecies(species) {
  return normalizeSpecies(species) === "cat" ? CAT_PHASES : DOG_PHASES;
}

/** Can this pet's profile show cycle tracking at all? Female, dog or cat, not already spayed. */
export function isCycleEligible(pet, medicalProfile) {
  if (!pet) return false;
  if (pet.gender !== "female") return false;
  if (!CYCLE_SPECIES.includes(normalizeSpecies(pet.species))) return false;
  if (canonicalSpayNeuter(medicalProfile?.spayed_neutered_status) === "Spayed") return false;
  return true;
}

function daysBetween(a, b) {
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

function parseLocalDate(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/**
 * Where a cycle is today: the phase key, the day number within it (1-based), and the day number
 * within the whole cycle. A manually-confirmed phase_dates entry always wins over the estimate for
 * every phase at or after it (an owner/vet correction should not un-happen the next day).
 */
export function currentPhase(cycle, species, today = new Date()) {
  if (!cycle?.start_date) return null;
  const phases = phasesForSpecies(species);
  const start = parseLocalDate(cycle.start_date);
  const dayOfCycle = daysBetween(start, today) + 1;
  if (cycle.ended_at && parseLocalDate(cycle.ended_at) <= today) return null;
  if (dayOfCycle < 1) return null;

  let cursor = 0;
  let phaseStart = start;
  for (let i = 0; i < phases.length; i++) {
    const phase = phases[i];
    const confirmed = cycle.phase_dates?.[phase.key];
    const thisPhaseStart = confirmed ? parseLocalDate(confirmed) : phaseStart;
    const nextConfirmed = cycle.phase_dates?.[phases[i + 1]?.key];
    const thisPhaseEnd = nextConfirmed
      ? parseLocalDate(nextConfirmed)
      : new Date(thisPhaseStart.getTime() + phase.days * 86400000);
    if (today < thisPhaseEnd || i === phases.length - 1) {
      return {
        key: phase.key,
        dayOfPhase: Math.max(1, daysBetween(thisPhaseStart, today) + 1),
        dayOfCycle,
      };
    }
    phaseStart = thisPhaseEnd;
    cursor += phase.days;
  }
  return null;
}
