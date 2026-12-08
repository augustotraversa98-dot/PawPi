// Species keys for the API: the server half of the "any-pet" model.
//
// The full configuration (words, capabilities, care lists) lives in the mobile app,
// anything/apps/mobile/src/constants/species.js. The API needs only the valid keys, their synonyms and a label for
// the few places the server writes the species out (public pet pages, emails). species.test.js fails if the keys here,
// the mobile file and the 0178 CHECK ever drift apart.

export const SPECIES_KEYS = Object.freeze([
  'dog',
  'cat',
  'bird',
  'horse',
  'reptile',
  'small_mammal',
  'fish',
  'other',
]);

export const DEFAULT_SPECIES = 'dog';

const SYNONYMS = {
  perro: 'dog',
  perra: 'dog',
  canine: 'dog',
  canino: 'dog',
  puppy: 'dog',
  cachorro: 'dog',
  gato: 'cat',
  gata: 'cat',
  feline: 'cat',
  felino: 'cat',
  kitten: 'cat',
  gatito: 'cat',
  ave: 'bird',
  pájaro: 'bird',
  pajaro: 'bird',
  parrot: 'bird',
  loro: 'bird',
  caballo: 'horse',
  yegua: 'horse',
  pony: 'horse',
  poni: 'horse',
  reptil: 'reptile',
  lizard: 'reptile',
  snake: 'reptile',
  turtle: 'reptile',
  tortuga: 'reptile',
  iguana: 'reptile',
  'small pet': 'small_mammal',
  rabbit: 'small_mammal',
  conejo: 'small_mammal',
  hamster: 'small_mammal',
  'guinea pig': 'small_mammal',
  cobayo: 'small_mammal',
  ferret: 'small_mammal',
  hurón: 'small_mammal',
  huron: 'small_mammal',
  pez: 'fish',
  peces: 'fish',
};

/** Any stored / typed value -> a species key. Empty -> "dog"; unknown -> "other". */
export function normalizeSpecies(raw) {
  const v = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!v) return DEFAULT_SPECIES;
  if (SPECIES_KEYS.includes(v)) return v;
  return SYNONYMS[v] || 'other';
}

/**
 * Read a `species` field from a request body.
 * @returns {{ value?: string, invalid?: boolean }} value = a key; undefined when the field was not sent;
 *   invalid when it was sent but is not a string (or is longer than any sensible name).
 */
export function readSpecies(raw) {
  if (raw === undefined) return {};
  if (raw === null) return { value: DEFAULT_SPECIES };
  if (typeof raw !== 'string' || raw.length > 40) return { invalid: true };
  return { value: normalizeSpecies(raw) };
}

const LABELS = {
  en: {
    dog: 'Dog',
    cat: 'Cat',
    bird: 'Bird',
    horse: 'Horse',
    reptile: 'Reptile',
    small_mammal: 'Small pet',
    fish: 'Fish',
    other: 'Pet',
  },
  es: {
    dog: 'Perro',
    cat: 'Gato',
    bird: 'Ave',
    horse: 'Caballo',
    reptile: 'Reptil',
    small_mammal: 'Mascota pequeña',
    fish: 'Pez',
    other: 'Mascota',
  },
};

/** Display name of a species for server-written text. Unknown language -> English. */
export function speciesLabel(species, lang = 'en') {
  const table = LABELS[lang === 'es' ? 'es' : 'en'];
  return table[normalizeSpecies(species)];
}

// Closed label set for metrics: the keys plus "none" (an event with no pet, or one whose species was not read).
export const SPECIES_METRIC_LABELS = Object.freeze([...SPECIES_KEYS, 'none']);

/** A metric label for a species value; anything unexpected -> "none" (never an unbounded series). */
export function speciesMetricLabel(raw) {
  if (raw === undefined || raw === null || raw === '') return 'none';
  return normalizeSpecies(raw);
}
