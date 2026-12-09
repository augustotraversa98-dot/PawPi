/**
 * What the profile forms send for the age (onboarding, Edit Pet Profile, the medical profile).
 * The form keeps `birthdayUnknown` (the owner chose "I don't know the exact date"), `birthday`, and the estimate
 * as typed (`ageYears`, `ageMonths`).
 */

import { parseWholeNumber } from "./decimal";

// The oldest dogs on record lived about 30 years. A bigger estimate is a typo ("2025" typed as years) and would be
// saved and shown as the pet's age. Months alone may go past 11 ("18 months" for a puppy), up to the same total.
export const AGE_MAX_YEARS = 30;
const AGE_MAX_MONTHS = AGE_MAX_YEARS * 12 + 11;

// A typed whole number, or null when blank (" " included) or unreadable.
const toNumber = (text) => parseWholeNumber(text).value ?? null;

/**
 * An estimate the form refuses instead of cutting or saving it: not whole numbers ("1,5"), or older than
 * AGE_MAX_YEARS. Message: t("common.invalidAge", { max: AGE_MAX_YEARS }).
 */
export function hasInvalidAge(form) {
  if (!form.birthdayUnknown) return false;
  const years = parseWholeNumber(form.ageYears, { max: AGE_MAX_YEARS });
  const months = parseWholeNumber(form.ageMonths, { max: AGE_MAX_MONTHS });
  if (years.invalid || months.invalid) return true;
  return (years.value ?? 0) * 12 + (months.value ?? 0) > AGE_MAX_MONTHS;
}

/**
 * Seed the age part of an edit form from a pet. A pet with a birthday starts with an empty estimate; otherwise
 * the estimate shows the age the server sent.
 */
export function ageFormFromPet(pet) {
  const birthdayUnknown = !pet?.birthday;
  return {
    birthdayUnknown,
    ageYears: birthdayUnknown ? (pet?.age_years?.toString() ?? "") : "",
    ageMonths: birthdayUnknown ? (pet?.age_months?.toString() ?? "") : "",
  };
}

/**
 * The estimate to include in a save, or null to leave it out. It is sent only when the owner switched to the
 * estimate or typed a different one, so an untouched age keeps the date it was first given.
 */
export function estimateToSave(form, seeded) {
  if (!form.birthdayUnknown) return null;
  const untouched =
    seeded?.birthdayUnknown &&
    form.ageYears === seeded.ageYears &&
    form.ageMonths === seeded.ageMonths;
  if (untouched) return null;
  return { years: toNumber(form.ageYears), months: toNumber(form.ageMonths) };
}

/** Whether the server that sent this pet can keep an estimate growing (it has the estimate fields). */
export function petKeepsEstimates(pet) {
  return !!pet && "age_estimate_months" in pet;
}
