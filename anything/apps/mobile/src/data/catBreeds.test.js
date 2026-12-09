import { CAT_BREEDS, COMMON_CAT_BREEDS } from "./catBreeds";
import { filterBreeds, hasExactBreedMatch, breedLabel, breedCatalog } from "./dogBreeds";

const t = require("@/i18n/testMock").makeReactI18nextMock("es").useTranslation().t;

test("sorted, unique, and every common breed is in the list", () => {
  expect([...CAT_BREEDS].sort((a, b) => a.localeCompare(b))).toEqual(CAT_BREEDS);
  expect(new Set(CAT_BREEDS).size).toBe(CAT_BREEDS.length);
  for (const b of COMMON_CAT_BREEDS) expect(CAT_BREEDS).toContain(b);
});

test("cat search uses the cat list, in English and in Spanish", () => {
  expect(filterBreeds("siam", 5, undefined, "cat")).toEqual(["Siamese"]);
  expect(filterBreeds("persa", 5, t, "cat")).toEqual(["Persian"]);
  expect(filterBreeds("labr", 5, undefined, "cat")).toEqual([]);
  expect(hasExactBreedMatch("Maine Coon", undefined, "cat")).toBe(true);
  expect(hasExactBreedMatch("Beagle", undefined, "cat")).toBe(false);
  expect(breedCatalog("cat").common).toBe(COMMON_CAT_BREEDS);
});

test("dog search is unchanged by default", () => {
  expect(filterBreeds("labr", 5)).toContain("Labrador Retriever");
  expect(hasExactBreedMatch("Beagle")).toBe(true);
});

test("Spanish labels for established cat breed names", () => {
  expect(breedLabel(t, "European Shorthair")).toBe("Europeo común");
  expect(breedLabel(t, "Maine Coon")).toBe("Maine Coon");
});
