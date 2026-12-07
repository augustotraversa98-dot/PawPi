// Species configuration: the ONE place that says what is different about a cat, a bird or a horse.
//
// Plan: "PawPi — Beyond dogs: multi-species enhancement" (Phase 0 + Phase 1). Screens never ask "is this a dog?":
// they read this file through useSpecies(pet) (hooks/useSpecies.js) and ask `can("walks")`, or take the list of
// routine types / care types / body areas for the pet.
//
// Rules:
//   • `pets.species` stores a STABLE lowercase key (migration 0178 CHECKs it). Display names come from i18n
//     (`species.names.<key>`), never from here, so English and Spanish stay in step.
//   • The key list is mirrored in anything/apps/web/src/lib/species.js and in the 0178 CHECK; a web test fails if
//     the three drift.
//   • Copy that names the animal uses i18next context: t(key, { context: copyContext(species) }). The dog copy is the
//     base key (unchanged), cats read `<key>_cat`, every other species the neutral `<key>_pet`. A missing variant
//     falls back to the base key, so nothing ever shows a raw key.
//   • Dog keeps everything it has today. Cat is the first fully supported second species. Every other species gets
//     the neutral words and the generic care set; specialist content (horse farrier, reptile habitat readings…)
//     comes later, one species at a time.

export const SPECIES_KEYS = Object.freeze([
  "dog",
  "cat",
  "bird",
  "horse",
  "reptile",
  "small_mammal",
  "fish",
  "other",
]);

// Shown first and fully supported (own words, own breed list, own care lists).
export const PRIMARY_SPECIES = Object.freeze(["dog", "cat"]);
export const DEFAULT_SPECIES = "dog";

// English + Spanish words people (or older data) may have typed, mapped to their key. Mirrors the 0178 backfill.
const SYNONYMS = {
  perro: "dog",
  perra: "dog",
  canine: "dog",
  canino: "dog",
  puppy: "dog",
  cachorro: "dog",
  gato: "cat",
  gata: "cat",
  feline: "cat",
  felino: "cat",
  kitten: "cat",
  gatito: "cat",
  ave: "bird",
  pájaro: "bird",
  pajaro: "bird",
  parrot: "bird",
  loro: "bird",
  caballo: "horse",
  yegua: "horse",
  pony: "horse",
  poni: "horse",
  reptil: "reptile",
  lizard: "reptile",
  snake: "reptile",
  turtle: "reptile",
  tortuga: "reptile",
  iguana: "reptile",
  "small pet": "small_mammal",
  rabbit: "small_mammal",
  conejo: "small_mammal",
  hamster: "small_mammal",
  "guinea pig": "small_mammal",
  cobayo: "small_mammal",
  ferret: "small_mammal",
  hurón: "small_mammal",
  huron: "small_mammal",
  pez: "fish",
  peces: "fish",
};

/** Any stored / typed value -> a species key. Empty -> "dog" (what every pet before 0178 was); unknown -> "other". */
export function normalizeSpecies(raw) {
  const v = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!v) return DEFAULT_SPECIES;
  if (SPECIES_KEYS.includes(v)) return v;
  return SYNONYMS[v] || "other";
}

export function isSpeciesKey(v) {
  return SPECIES_KEYS.includes(v);
}

// Capability flags. A screen asks can(flag); it never compares species names.
//   walks          walk routines, the walk timer, Apple Health walk distance
//   social_walks   walks with buddies, walk requests to walkers
//   training       the training curriculum (dogs only until cat content is written and reviewed)
//   flea_tick      flea / tick prevention as a care type
//   heartworm      heartworm prevention as a care type
//   vaccines       vaccines as a usual care type (still addable as "Other" for anyone)
const CAPABILITIES = {
  dog: { walks: true, social_walks: true, training: true, flea_tick: true, heartworm: true, vaccines: true },
  cat: { walks: false, social_walks: false, training: false, flea_tick: true, heartworm: false, vaccines: true },
  bird: { walks: false, social_walks: false, training: false, flea_tick: false, heartworm: false, vaccines: false },
  horse: { walks: false, social_walks: false, training: false, flea_tick: false, heartworm: false, vaccines: true },
  reptile: { walks: false, social_walks: false, training: false, flea_tick: false, heartworm: false, vaccines: false },
  small_mammal: {
    walks: false,
    social_walks: false,
    training: false,
    flea_tick: true,
    heartworm: false,
    vaccines: true,
  },
  fish: { walks: false, social_walks: false, training: false, flea_tick: false, heartworm: false, vaccines: false },
  other: { walks: false, social_walks: false, training: false, flea_tick: false, heartworm: false, vaccines: false },
};

export const CAPABILITY_KEYS = Object.freeze(Object.keys(CAPABILITIES.dog));

/** Does a pet of this species have this capability? Unknown species -> "other"; unknown flag -> false. */
export function speciesCan(species, capability) {
  const key = normalizeSpecies(species);
  return CAPABILITIES[key]?.[capability] === true;
}

// Copy context (i18next `context`): dog = base key (today's copy, unchanged), cat = "_cat", everyone else = "_pet".
export function copyContext(species) {
  const key = normalizeSpecies(species);
  if (key === "dog") return undefined;
  if (key === "cat") return "cat";
  return "pet";
}

// Which breed list the picker shows. Species without a list take free text ("Budgerigar", "Bearded dragon").
export function breedListFor(species) {
  const key = normalizeSpecies(species);
  if (key === "dog" || key === "cat") return key;
  return null;
}

// Routine types offered when creating a routine, in display order. Values are ROUTINE_TYPES (data/routinesData.js);
// kept as plain strings here so this file has no imports.
const ALL_ROUTINE_TYPES = ["feeding", "walk", "photo_check", "medical_care", "wellness_check", "vet_appointment"];

export function routineTypesFor(species) {
  return ALL_ROUTINE_TYPES.filter((type) => type !== "walk" || speciesCan(species, "walks"));
}

// Medical Care subtypes (MEDICAL_CARE_SUBTYPES values). Medication, deworming, supplement and other fit everyone.
const ALL_MEDICAL_CARE = ["medication", "vaccine", "flea_tick", "deworming", "heartworm", "supplement", "other"];

export function medicalCareTypesFor(species) {
  return ALL_MEDICAL_CARE.filter((type) => {
    if (type === "vaccine") return speciesCan(species, "vaccines");
    if (type === "flea_tick") return speciesCan(species, "flea_tick");
    if (type === "heartworm") return speciesCan(species, "heartworm");
    return true;
  });
}

// Photo Check body areas (BODY_AREAS values). Paws read "Paws & claws" for a cat through the copy context.
const ALL_BODY_AREAS = ["paws", "ears", "eyes", "teeth", "skin_fur", "face", "full_body", "other"];
const BODY_AREAS_BY_SPECIES = {
  dog: ALL_BODY_AREAS,
  cat: ALL_BODY_AREAS,
  small_mammal: ALL_BODY_AREAS,
  horse: ["eyes", "teeth", "skin_fur", "face", "full_body", "other"],
};
const GENERIC_BODY_AREAS = ["eyes", "skin_fur", "full_body", "other"];

export function bodyAreasFor(species) {
  return BODY_AREAS_BY_SPECIES[normalizeSpecies(species)] || GENERIC_BODY_AREAS;
}

/** True when a body area fits the species (an existing routine on another area still shows; only new ones are filtered). */
export function bodyAreaFits(species, area) {
  return bodyAreasFor(species).includes(area);
}

// Tile order in "What kind of pet?" pickers: the two main species, then the rest.
export const SPECIES_PICKER_ORDER = SPECIES_KEYS;

// Emoji shown on species tiles (the app already uses emoji for routine and care types). Never 🐾: the brand kit
// keeps the paw for the PawPi mark.
export const SPECIES_EMOJI = Object.freeze({
  dog: "🐶",
  cat: "🐱",
  bird: "🐦",
  horse: "🐴",
  reptile: "🦎",
  small_mammal: "🐹",
  fish: "🐠",
  other: "✨",
});

// The emoji that stands for this pet in titles, avatars and empty states. Only a real animal emoji: "other" (and
// anything unknown) gets none, so the screen shows no emoji rather than a wrong one. The ✨ above is only for the
// "Other" tile in the species picker.
export function speciesEmoji(species) {
  const key = normalizeSpecies(species);
  return key === "other" ? "" : SPECIES_EMOJI[key] || "";
}
