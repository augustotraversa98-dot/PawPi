// useSpecies(pet): everything a screen needs to know about a pet's species, from ONE config (constants/species.js).
// Screens ask `can("walks")` or take the lists below; they never compare species names themselves.
//
//   species           the stable key ("dog", "cat", …); a pet without one reads as "dog" (every pet before 0178)
//   context           i18next context for copy that names the animal: undefined (dog, base key) | "cat" | "pet"
//   tx(key, opts)     t() with that context: `<key>_cat` / `<key>_pet` when the variant exists, else the base key
//   name              the species' display name ("Cat" / "Gato")
//   can(capability)   capability flags (walks, social_walks, training, flea_tick, heartworm, vaccines)
//   routineTypes, medicalCareTypes, bodyAreas   the lists offered when creating a routine / care item / photo check
//
// No argument: the ACTIVE pet (useCurrentPet).

import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { speciesT, speciesName } from "@/utils/speciesCopy";
import {
  bodyAreasFor,
  copyContext,
  medicalCareTypesFor,
  normalizeSpecies,
  routineTypesFor,
  speciesCan,
} from "@/constants/species";

/** Pure: the species view of a species value (used by the hook and by non-hook code). */
export function speciesInfo(rawSpecies) {
  const species = normalizeSpecies(rawSpecies);
  return {
    species,
    context: copyContext(species),
    can: (capability) => speciesCan(species, capability),
    routineTypes: routineTypesFor(species),
    medicalCareTypes: medicalCareTypesFor(species),
    bodyAreas: bodyAreasFor(species),
  };
}

export { speciesT, speciesName };

export function useSpeciesOf(rawSpecies) {
  const { t } = useTranslation();
  const info = useMemo(() => speciesInfo(rawSpecies), [rawSpecies]);
  const tx = useCallback((key, opts) => speciesT(t, info.species, key, opts), [t, info.species]);
  return { ...info, tx, name: t(`species.names.${info.species}`) };
}

export default function useSpecies(pet) {
  const { data: currentPet } = useCurrentPet();
  const target = pet === undefined ? currentPet : pet;
  return useSpeciesOf(target?.species);
}
