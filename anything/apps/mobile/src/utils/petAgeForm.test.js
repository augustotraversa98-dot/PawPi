// R5-1: an estimated age is read as whole numbers within a plausible dog's life, and a blank (" ") is blank.
import { AGE_MAX_YEARS, estimateToSave, hasInvalidAge } from "./petAgeForm";
import en from "@/i18n/locales/en.json";
import es from "@/i18n/locales/es.json";

const est = (ageYears, ageMonths = "") => ({ birthdayUnknown: true, ageYears, ageMonths });

describe("hasInvalidAge", () => {
  test.each([
    ["3", ""],
    ["", "18"],
    ["30", "11"],
    [" 4 ", ""],
    ["0", "6"],
  ])("accepts %p years %p months", (years, months) => {
    expect(hasInvalidAge(est(years, months))).toBe(false);
  });

  test.each([
    ["1,5", ""],
    ["31", ""],
    ["2019", ""],
    ["", "400"],
    ["30", "12"],
    ["-1", ""],
    ["🐶", ""],
  ])("refuses %p years %p months", (years, months) => {
    expect(hasInvalidAge(est(years, months))).toBe(true);
  });

  test("a pet with a birth date is never refused for the hidden estimate", () => {
    expect(hasInvalidAge({ birthdayUnknown: false, ageYears: "2019", ageMonths: "" })).toBe(false);
  });
});

describe("estimateToSave", () => {
  test("whitespace-only fields are sent as null, not NaN", () => {
    expect(estimateToSave(est(" ", "6"), null)).toEqual({ years: null, months: 6 });
  });
});

test.each([["en", en], ["es", es]])("the %s message names the limit", (_lang, catalog) => {
  expect(catalog.common.invalidAge).toContain("{{max}}");
  expect(AGE_MAX_YEARS).toBe(30);
});
