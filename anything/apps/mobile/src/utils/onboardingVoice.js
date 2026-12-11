// Onboarding by voice: what the owner said about the new pet (read by /api/smart-entry/pet-profile) → the wizard's form.
// Pure, so the mapping is unit-tested. Only fields the owner said change; everything else keeps what is on screen, and
// every step can still be edited by hand.

import { normalizeSpecies, breedListFor } from "@/constants/species";
import { decimalToInput } from "@/utils/decimal";
import { filterBreeds, hasExactBreedMatch, breedCatalog, breedLabel, normalizeBreed } from "@/data/dogBreeds";

const MIXED_VALUE = "Mixed Breed"; // BreedPicker's stored value for the pinned "Mixed breed" option
const MIXED_WORDS = /^(mestiz[oa]|mixed( breed)?|mix|cruza|cruzad[oa]|callejer[oa]|sin raza|mutt|de la calle|com[uú]n( europeo)?)$/;

/**
 * The owner's breed words → the picker's canonical breed when it is clearly one (exact name, Spanish name, "mestizo", or
 * the only breed that starts with it: "Golden" → Golden Retriever). Otherwise their own words (the picker saves custom
 * breeds too). Species without a breed list keep the words as said ("periquito").
 */
export function matchBreed(said, { t, species }) {
  const words = String(said || "").trim();
  if (!words || breedListFor(species) === null) return words;
  const q = normalizeBreed(words);
  if (MIXED_WORDS.test(q)) return MIXED_VALUE;
  if (hasExactBreedMatch(words, t, species)) {
    const exact = breedCatalog(species).list.find((b) => normalizeBreed(b) === q || (t && normalizeBreed(breedLabel(t, b)) === q));
    return exact || words;
  }
  const options = filterBreeds(words, 2, t, species);
  return options.length === 1 ? options[0] : words;
}

/**
 * applyVoiceFields(formData, fields, { t, lang }) → { formData, filled }
 *   fields: the server's checked fields ({ species, name, breed, birthday | age_years+age_months, gender, weight,
 *           weight_unit, adoption_date, notes }). filled: the form keys that changed, for the "Got it" line.
 */
export function applyVoiceFields(formData, fields, { t, lang } = {}) {
  const next = { ...formData };
  const filled = [];
  const set = (key, value) => {
    if (value === undefined || value === null || value === "" || next[key] === value) return;
    next[key] = value;
    filled.push(key);
  };
  if (!fields || typeof fields !== "object") return { formData: next, filled };

  if (fields.species) set("species", normalizeSpecies(fields.species));
  if (fields.name) set("name", String(fields.name).trim());
  if (fields.breed) set("breed", matchBreed(fields.breed, { t, species: next.species }));

  if (fields.birthday) {
    set("birthday", fields.birthday);
    next.birthdayUnknown = false;
    next.ageYears = "";
    next.ageMonths = "";
  } else if (Number.isInteger(fields.age_years) || Number.isInteger(fields.age_months)) {
    const years = fields.age_years || 0;
    const months = fields.age_months || 0;
    if (years > 0 || months > 0) {
      next.birthday = "";
      next.birthdayUnknown = true;
      set("ageYears", years > 0 ? String(years) : "");
      set("ageMonths", months > 0 ? String(months) : "");
    }
  }

  if (fields.gender === "female" || fields.gender === "male") set("gender", fields.gender);
  // The weight field holds two decimals (utils/decimal.js): a 35 g budgie becomes 0,04 kg.
  const weight = typeof fields.weight === "number" ? Math.round(fields.weight * 100) / 100 : 0;
  if (weight > 0) {
    if (fields.weight_unit === "kg" || fields.weight_unit === "lbs") set("weightUnit", fields.weight_unit);
    set("weight", decimalToInput(weight, lang));
  }
  if (fields.adoption_date) set("adoptionDate", fields.adoption_date);
  if (fields.notes) {
    const said = String(fields.notes).trim();
    const current = String(next.notes || "").trim();
    if (said && !current.includes(said)) set("notes", current ? `${current}\n${said}` : said);
  }
  return { formData: next, filled };
}
