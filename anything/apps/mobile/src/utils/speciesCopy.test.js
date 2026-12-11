// Species copy resolves in each pet's own words, in English and Spanish, with the dog copy unchanged.
import { speciesT, speciesName, petT } from "./speciesCopy";
import { speciesEmoji } from "@/constants/species";

const mockT = (lang) => require("@/i18n/testMock").makeReactI18nextMock(lang).useTranslation().t;

describe("speciesT", () => {
  test.each([
    ["en", "dog", "1 paw", "Leave a bark for Luna…"],
    ["en", "cat", "1 paw", "Leave a meow for Luna…"],
    ["en", "bird", "1 paw", "Leave a comment for Luna…"],
    ["es", "dog", "1 patita", "Dejale un ladrido a Luna…"],
    ["es", "cat", "1 patita", "Dejale un maullido a Luna…"],
    ["es", "reptile", "1 patita", "Dejale un comentario a Luna…"],
  ])("%s / %s", (lang, species, paws, placeholder) => {
    const t = mockT(lang);
    expect(speciesT(t, species, "feed.pawsCount", { count: 1 })).toBe(paws);
    expect(speciesT(t, species, "feed.barkModal.placeholder", { name: "Luna" })).toBe(placeholder);
  });

  test("plural and missing-variant fallback", () => {
    const t = mockT("en");
    // Likes are "paws"/"patitas" for every species, so PawPi reads the same everywhere.
    expect(speciesT(t, "cat", "feed.pawsCount", { count: 3 })).toBe("3 paws");
    expect(speciesT(t, "bird", "feed.pawPhotoAction")).toBe("Give a paw");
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

describe("petT: lines that name the pet's kind", () => {
  test.each([
    ["en", "dog", "What did your dog eat?"],
    ["en", "cat", "What did your cat eat?"],
    ["en", "small_mammal", "What did your pet eat?"],
    ["en", undefined, "What did your pet eat?"],
    ["es", "cat", "¿Qué comió tu gato?"],
    ["es", "bird", "¿Qué comió tu ave?"],
    ["es", "other", "¿Qué comió tu mascota?"],
  ])("%s / %s", (lang, species, text) => {
    expect(petT(mockT(lang), species, "trackers.foodWater.quickPrompt")).toBe(text);
  });
});

test("speciesEmoji: the pet's own emoji, none for other", () => {
  expect(speciesEmoji("dog")).toBe("🐶");
  expect(speciesEmoji("cat")).toBe("🐱");
  expect(speciesEmoji("other")).toBe("");
});
