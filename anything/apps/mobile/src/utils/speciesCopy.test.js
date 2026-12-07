// Species copy resolves in each pet's own words, in English and Spanish, with the dog copy unchanged.
import { speciesT, speciesName } from "./speciesCopy";

const mockT = (lang) => require("@/i18n/testMock").makeReactI18nextMock(lang).useTranslation().t;

describe("speciesT", () => {
  test.each([
    ["en", "dog", "1 paw", "Leave a bark for Luna…"],
    ["en", "cat", "1 purr", "Leave a meow for Luna…"],
    ["en", "bird", "1 heart", "Leave a comment for Luna…"],
    ["es", "dog", "1 patita", "Dejale un ladrido a Luna…"],
    ["es", "cat", "1 ronroneo", "Dejale un maullido a Luna…"],
    ["es", "reptile", "1 corazón", "Dejale un comentario a Luna…"],
  ])("%s / %s", (lang, species, paws, placeholder) => {
    const t = mockT(lang);
    expect(speciesT(t, species, "feed.pawsCount", { count: 1 })).toBe(paws);
    expect(speciesT(t, species, "feed.barkModal.placeholder", { name: "Luna" })).toBe(placeholder);
  });

  test("plural and missing-variant fallback", () => {
    const t = mockT("en");
    expect(speciesT(t, "cat", "feed.pawsCount", { count: 3 })).toBe("3 purrs");
    // No cat variant for this key: the base copy shows, never a raw key.
    expect(speciesT(t, "cat", "feed.photoA11y", { name: "Luna" })).toBe("Photo of Luna");
  });

  test("a pet without a species reads exactly as a dog does today", () => {
    const t = mockT("en");
    expect(speciesT(t, undefined, "onboarding.nameTitle")).toBe("What's your dog's name?");
    expect(speciesT(t, "dog", "onboarding.nameTitle")).toBe("What's your dog's name?");
  });

  test("species names in both languages", () => {
    expect(speciesName(mockT("en"), "small_mammal")).toBe("Small pet");
    expect(speciesName(mockT("es"), "cat")).toBe("Gato");
    expect(speciesName(mockT("es"), "whatever")).toBe("Otro");
  });
});
