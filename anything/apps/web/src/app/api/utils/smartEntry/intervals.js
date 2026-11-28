// TYPICAL INTERVALS — the one reviewed table behind every "Suggested - typical interval, confirm with your vet" reminder.
//
// !!! A PERSON MUST REVIEW THIS TABLE BEFORE SMART_ENTRY_ENABLED IS TURNED ON (a vet, ideally). !!!
//
// It is deliberately small and conservative:
//   • dog and cat only. Another species gets NO suggestion until someone adds it here (add a key to TYPICAL_INTERVALS and its
//     matchers to FAMILIES);
//   • only products and vaccines recognised by name. An unknown name gets NO suggestion;
//   • intervals are months, and only 1, 3, 6 or 12 (the repeats a Medical Care routine can express);
//   • no suggestion for a pet under 12 months old: puppy and kitten schedules are different (see MIN_AGE_MONTHS);
//   • nothing here is ever saved without the owner confirming it, and the owner can change the date and the repeat.
//
// It lives here, in code, and NOT in the model prompt: the model never decides an interval.

export const MIN_AGE_MONTHS = 12;

export const TYPICAL_INTERVALS = {
  dog: {
    vaccine: {
      rabies: 12,
      core_combo: 12, // distemper / parvo combinations ("sextuple", DHPP)
      kennel_cough: 12,
      leptospirosis: 12,
    },
    preventive: {
      flea_tick_monthly: 1,
      flea_tick_12_weeks: 3, // fluralaner (Bravecto). Its 1-month and 12-month versions are NOT told apart: review.
      deworming: 3,
      heartworm: 1,
    },
  },
  cat: {
    vaccine: {
      rabies: 12,
      core_combo: 12, // "triple felina", FVRCP
      felv: 12,
    },
    preventive: {
      flea_tick_monthly: 1,
      flea_tick_12_weeks: 3,
      deworming: 3,
      heartworm: 1,
    },
  },
};

// Name → family, per kind. Patterns run on the normalized name (lower case, no accents). ORDER MATTERS: the first match wins
// ("heartworm" before "worm"; products with their own schedule before the generic words). A `null` family means "recognised,
// and deliberately no suggestion" (long-acting products whose interval this table does not hold).
const FAMILIES = {
  vaccine: [
    ["rabies", /\b(rabies|rabia|antirrabica|antirabica)\b/],
    ["kennel_cough", /\b(bordetella|kennel cough|tos de (las )?perreras)\b/],
    ["felv", /\b(felv|feline leukemia|leucemia( felina)?)\b/],
    ["core_combo", /\b(dhpp|dhlpp|da2pp|distemper|moquillo|parvo(virus)?|sextuple|quintuple|octuple|fvrcp|triple felina|panleu[ck]openia)\b/],
    ["leptospirosis", /\b(lepto|leptospirosis)\b/],
  ],
  preventive: [
    [null, /\b(seresto|collar|proheart|quantum|injectable|inyectable)\b/],
    ["heartworm", /\b(heartworm|heartgard|dirofilaria|gusano del corazon)\b/],
    ["flea_tick_12_weeks", /\b(bravecto|fluralaner)\b/],
    ["flea_tick_monthly", /\b(nexgard|simparica|frontline|advantage|advantix|credelio|revolution|stronghold|antipulgas|pipetas?|pulgas?|garrapatas?|fleas?|ticks?)\b/],
    ["deworming", /\b(deworm(er|ing)?|wormer|drontal|milbemax|desparasitante|desparasitacion|antiparasitario interno)\b/],
  ],
};

export function normalizeName(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normalizeSpecies(species) {
  const value = normalizeName(species);
  if (["dog", "perro", "perra", "canine", "canino"].includes(value)) return "dog";
  if (["cat", "gato", "gata", "feline", "felino"].includes(value)) return "cat";
  return value || null;
}

/** The family of a vaccine or preventive product by its name, or null. kind: "vaccine" | "preventive". */
export function familyFor(kind, name) {
  const text = normalizeName(name);
  if (!text) return null;
  const hit = (FAMILIES[kind] || []).find(([, pattern]) => pattern.test(text));
  return hit ? hit[0] : null;
}

/**
 * The typical repeat in months for this species and name, or null when there is none to suggest.
 * ageMonths: the pet's age, or null when unknown.
 */
export function typicalIntervalMonths({ species, kind, name, ageMonths = null }) {
  const table = TYPICAL_INTERVALS[normalizeSpecies(species)]?.[kind];
  if (!table) return null;
  if (ageMonths !== null && ageMonths < MIN_AGE_MONTHS) return null;
  const family = familyFor(kind, name);
  return family ? (table[family] ?? null) : null;
}
