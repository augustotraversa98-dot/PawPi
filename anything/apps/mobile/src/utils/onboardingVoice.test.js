// Onboarding by voice: the server's checked fields → the wizard's form. Only what was said changes.

import { applyVoiceFields, matchBreed } from "./onboardingVoice";

const empty = {
  photo: null, species: "dog", name: "", handle: "", breed: "", birthdayUnknown: false, birthday: "",
  ageYears: "", ageMonths: "", gender: "", weight: "", weightUnit: "kg", adoptionDate: "", notes: "",
};
const t = (key) => key;

describe("applyVoiceFields", () => {
  it("fills a whole description: a budgie called Phoebe, an estimated age, female, 35 g", () => {
    const { formData, filled } = applyVoiceFields(
      empty,
      { species: "bird", name: "Phoebe", breed: "periquito", age_years: 2, age_months: 9, gender: "female", weight: 0.035, weight_unit: "kg" },
      { t, lang: "es" },
    );
    expect(formData).toMatchObject({
      species: "bird", name: "Phoebe", breed: "periquito", birthdayUnknown: true, birthday: "",
      ageYears: "2", ageMonths: "9", gender: "female", weight: "0,04", weightUnit: "kg",
    });
    expect(filled).toEqual(expect.arrayContaining(["species", "name", "breed", "ageYears", "ageMonths", "gender", "weight"]));
  });

  it("a birth date replaces an estimate; nothing said leaves the form as it was", () => {
    const start = { ...empty, name: "Mango", birthdayUnknown: true, ageYears: "3" };
    const { formData } = applyVoiceFields(start, { birthday: "2023-05-02" }, { t });
    expect(formData).toMatchObject({ name: "Mango", birthday: "2023-05-02", birthdayUnknown: false, ageYears: "", ageMonths: "" });
    expect(applyVoiceFields(start, {}, { t })).toEqual({ formData: start, filled: [] });
    expect(applyVoiceFields(start, null, { t }).formData).toEqual(start);
  });

  it("notes are added to what was typed, never replace it; adoption and pounds pass through", () => {
    const { formData } = applyVoiceFields({ ...empty, notes: "Le gusta la pelota" }, { notes: "es miedosa", adoption_date: "2025-01-04", weight: 12, weight_unit: "lbs" }, { t, lang: "en" });
    expect(formData.notes).toBe("Le gusta la pelota\nes miedosa");
    expect(formData.adoptionDate).toBe("2025-01-04");
    expect(formData).toMatchObject({ weight: "12", weightUnit: "lbs" });
  });
});

describe("matchBreed", () => {
  it("maps clear dog breeds and mixed words to the picker's values, keeps anything else as said", () => {
    expect(matchBreed("Labrador Retriever", { t, species: "dog" })).toBe("Labrador Retriever");
    expect(matchBreed("mestizo", { t, species: "dog" })).toBe("Mixed Breed");
    expect(matchBreed("perro raro inventado", { t, species: "dog" })).toBe("perro raro inventado");
    expect(matchBreed("periquito", { t, species: "bird" })).toBe("periquito");
  });
});
