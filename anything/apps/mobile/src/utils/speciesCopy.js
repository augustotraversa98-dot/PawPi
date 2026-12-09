// Species-aware copy helpers (pure, no React): the same key reads in each pet's own words.
// Dog = the base key (today's copy, unchanged); cat = `<key>_cat`; every other species = `<key>_pet`.
// i18next falls back to the base key when a variant is missing, so a raw key never shows.

import { copyContext, normalizeSpecies } from "@/constants/species";

/** t() with a species context. `opts.context` from the caller wins. */
export function speciesT(t, rawSpecies, key, opts) {
  const context = copyContext(rawSpecies);
  if (!context) return t(key, opts);
  return t(key, { context, ...(opts || {}) });
}

/** Display name of a species ("Cat" / "Gato"). */
export function speciesName(t, rawSpecies) {
  return t(`species.names.${normalizeSpecies(rawSpecies)}`);
}

/** The pet's kind as a plain noun for "your {{kind}}" lines: "dog" / "cat" / "bird" (EN), "perro" / "gato" / "ave" (ES).
 *  Small mammals, "other" and an unknown pet read "pet" / "mascota". */
export function speciesNoun(t, rawSpecies) {
  if (rawSpecies == null || rawSpecies === "") return t("species.nouns.other");
  return t(`species.nouns.${normalizeSpecies(rawSpecies)}`);
}

/** t() for a line that names the pet's kind with {{kind}} ("What did your {{kind}} eat?"). */
export function petT(t, rawSpecies, key, opts) {
  return t(key, { kind: speciesNoun(t, rawSpecies), ...(opts || {}) });
}
