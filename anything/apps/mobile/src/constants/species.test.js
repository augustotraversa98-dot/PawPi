import {
  SPECIES_KEYS,
  PRIMARY_SPECIES,
  normalizeSpecies,
  speciesCan,
  copyContext,
  breedListFor,
  routineTypesFor,
  medicalCareTypesFor,
  bodyAreasFor,
  bodyAreaFits,
  CAPABILITY_KEYS,
  SPECIES_EMOJI,
} from "./species";
import { SPECIES as TELEMETRY_SPECIES } from "@/telemetry/registry";

describe("species config", () => {
  test("8 stable keys, dog and cat first; the telemetry registry lists the same keys", () => {
    expect(SPECIES_KEYS).toEqual(["dog", "cat", "bird", "horse", "reptile", "small_mammal", "fish", "other"]);
    expect(PRIMARY_SPECIES).toEqual(["dog", "cat"]);
    expect(TELEMETRY_SPECIES).toEqual([...SPECIES_KEYS]);
  });

  test("normalizes stored and typed values", () => {
    expect(normalizeSpecies(undefined)).toBe("dog");
    expect(normalizeSpecies("")).toBe("dog");
    expect(normalizeSpecies("Dog")).toBe("dog");
    expect(normalizeSpecies(" Gato ")).toBe("cat");
    expect(normalizeSpecies("conejo")).toBe("small_mammal");
    expect(normalizeSpecies("dragon")).toBe("other");
  });

  test("a dog keeps every capability it has today", () => {
    for (const cap of CAPABILITY_KEYS) expect(speciesCan("dog", cap)).toBe(true);
    expect(speciesCan(undefined, "walks")).toBe(true); // a pet without a species is a dog (pre-0178)
  });

  test("a cat has no walks, social walks, training or heartworm, but keeps vaccines and flea & tick", () => {
    expect(speciesCan("cat", "walks")).toBe(false);
    expect(speciesCan("cat", "social_walks")).toBe(false);
    expect(speciesCan("cat", "training")).toBe(false);
    expect(speciesCan("cat", "heartworm")).toBe(false);
    expect(speciesCan("cat", "vaccines")).toBe(true);
    expect(speciesCan("cat", "flea_tick")).toBe(true);
    expect(speciesCan("cat", "unknown_flag")).toBe(false);
  });

  test("copy context: dog = base copy, cat = _cat, everyone else = _pet", () => {
    expect(copyContext("dog")).toBeUndefined();
    expect(copyContext(null)).toBeUndefined();
    expect(copyContext("cat")).toBe("cat");
    expect(copyContext("bird")).toBe("pet");
    expect(copyContext("other")).toBe("pet");
  });

  test("breed lists only for dog and cat", () => {
    expect(breedListFor("dog")).toBe("dog");
    expect(breedListFor("cat")).toBe("cat");
    expect(breedListFor("reptile")).toBeNull();
  });

  test("routine and care lists follow the species", () => {
    expect(routineTypesFor("dog")).toContain("walk");
    expect(routineTypesFor("cat")).not.toContain("walk");
    expect(routineTypesFor("cat")).toEqual(["feeding", "photo_check", "medical_care", "wellness_check", "vet_appointment"]);
    expect(medicalCareTypesFor("dog")).toEqual(["medication", "vaccine", "flea_tick", "deworming", "heartworm", "supplement", "other"]);
    expect(medicalCareTypesFor("cat")).toEqual(["medication", "vaccine", "flea_tick", "deworming", "supplement", "other"]);
    expect(medicalCareTypesFor("reptile")).toEqual(["medication", "deworming", "supplement", "other"]);
    expect(bodyAreasFor("cat")).toContain("paws");
    expect(bodyAreaFits("horse", "paws")).toBe(false);
    expect(bodyAreasFor("fish")).toEqual(["eyes", "skin_fur", "full_body", "other"]);
  });

  test("every species has a tile emoji, and none is the paw", () => {
    for (const key of SPECIES_KEYS) {
      expect(SPECIES_EMOJI[key]).toBeTruthy();
      expect(SPECIES_EMOJI[key]).not.toBe("🐾");
    }
  });
});
