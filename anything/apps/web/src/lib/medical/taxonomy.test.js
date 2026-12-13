import { describe, it, expect } from "vitest";

// The coded vocabulary of a medical record. Two things are tested here above all: that a code is never GUESSED, and
// that every key has words in both languages — a key with no label would reach a vet's screen as `canine_quintuple`.
import {
  ALLERGEN_KINDS,
  ALLERGY_SEVERITIES,
  BODY_SYSTEMS,
  LABELS,
  MED_FREQUENCIES,
  PREVENTIVE_KINDS,
  SPECIES,
  VACCINES,
  VACCINE_DISEASES,
  VACCINE_KEYS,
  VISIT_TYPES,
  coversDisease,
  diseasesCovered,
  labelFor,
  matchAllergenKind,
  matchAllergySeverity,
  matchBodySystems,
  matchMedFrequency,
  matchPreventiveKind,
  matchSpecies,
  matchVaccine,
  matchVisitType,
  optionsFor,
  suggestIn,
  suggestVaccine,
} from "./taxonomy";

describe("the sets themselves", () => {
  it("keeps migration 0178's eight species keys, exactly", () => {
    expect(SPECIES).toEqual(["dog", "cat", "bird", "horse", "reptile", "small_mammal", "fish", "other"]);
  });

  it("uses the preventive types the database already stores", () => {
    expect(PREVENTIVE_KINDS).toContain("deworming");
    expect(PREVENTIVE_KINDS).toContain("flea_tick");
  });

  it("has no duplicate keys anywhere", () => {
    for (const set of [SPECIES, VISIT_TYPES, BODY_SYSTEMS, ALLERGEN_KINDS, ALLERGY_SEVERITIES, MED_FREQUENCIES, PREVENTIVE_KINDS, VACCINE_DISEASES, VACCINE_KEYS]) {
      expect(new Set(set).size).toBe(set.length);
    }
  });

  it("only names diseases it also defines", () => {
    for (const vaccine of VACCINES) {
      for (const disease of vaccine.covers) expect(VACCINE_DISEASES).toContain(disease);
      expect(vaccine.species.every((s) => SPECIES.includes(s))).toBe(true);
    }
  });
});

describe("labels", () => {
  const SETS = {
    species: SPECIES,
    visit_type: VISIT_TYPES,
    body_system: BODY_SYSTEMS,
    allergen_kind: ALLERGEN_KINDS,
    allergy_severity: ALLERGY_SEVERITIES,
    med_frequency: MED_FREQUENCIES,
    preventive_kind: PREVENTIVE_KINDS,
    vaccine_disease: VACCINE_DISEASES,
  };

  it("gives every key of every set words in English and Spanish", () => {
    for (const [set, keys] of Object.entries(SETS)) {
      for (const key of keys) {
        expect(LABELS[set]?.[key], `${set}.${key}`).toBeTruthy();
        expect(labelFor(set, key, "en")).not.toBe(key);
        expect(labelFor(set, key, "es")).not.toBe(key);
      }
    }
  });

  it("labels no key the set does not declare", () => {
    for (const [set, keys] of Object.entries(SETS)) {
      expect(Object.keys(LABELS[set]).sort()).toEqual([...keys].sort());
    }
  });

  it("names every vaccine in both languages", () => {
    for (const vaccine of VACCINES) {
      expect(vaccine.es).toBeTruthy();
      expect(vaccine.en).toBeTruthy();
      expect(vaccine.aliases.length).toBeGreaterThan(0);
    }
  });

  it("falls back to the key rather than showing nothing", () => {
    expect(labelFor("species", "unicorn")).toBe("unicorn");
    expect(labelFor("nope", "dog")).toBe("dog");
    expect(labelFor("species", null)).toBe("");
  });

  it("builds a picker in the set's own order", () => {
    const options = optionsFor("allergy_severity", "es");
    expect(options.map((o) => o.key)).toEqual(["mild", "moderate", "severe", "anaphylactic"]);
    expect(options[3].label).toBe("Anafiláctica");
  });
});

describe("matching what a vet wrote", () => {
  it("reads species in either language, accents and case aside", () => {
    expect(matchSpecies("Perro")).toBe("dog");
    expect(matchSpecies("CANINO")).toBe("dog");
    expect(matchSpecies("gata")).toBe("cat");
    expect(matchSpecies("Conejo")).toBe("small_mammal");
    expect(matchSpecies("hurón")).toBe("small_mammal");
  });

  it("never defaults to dog: an unknown species is left for the vet", () => {
    expect(matchSpecies("animal exótico")).toBeNull();
    expect(matchSpecies("")).toBeNull();
    expect(matchSpecies(null)).toBeNull();
    expect(matchSpecies("mascota")).toBeNull();
  });

  it("reads why the animal came in", () => {
    expect(matchVisitType("Control anual")).toBe("checkup");
    expect(matchVisitType("urgencia 3 am")).toBe("emergency");
    expect(matchVisitType("Castración")).toBe("surgery");
    expect(matchVisitType("consulta")).toBeNull();
  });

  it("gives up when two codes could be meant", () => {
    // "control post quirúrgico" is both a follow-up and surgery: neither is chosen.
    expect(matchVisitType("control post quirurgico")).toBeNull();
  });

  it("does not match a word inside another word", () => {
    // "ar" is an alias of the rabies vaccine; it must not be found inside "artrosis".
    expect(matchVaccine("artrosis")).toBeNull();
    expect(matchSpecies("cansado")).toBeNull();
  });

  it("tags a diagnosis with every system it names", () => {
    expect(matchBodySystems("Insuficiencia renal crónica")).toEqual(["kidney"]);
    expect(matchBodySystems("Otitis bilateral y dermatitis")).toEqual(expect.arrayContaining(["ears", "skin"]));
    expect(matchBodySystems("se lo ve decaído")).toEqual([]);
  });

  it("reads allergy fields", () => {
    expect(matchAllergenKind("alimento (pollo)")).toBe("food");
    expect(matchAllergySeverity("Grave")).toBe("severe");
    expect(matchAllergySeverity("anafiláctica")).toBe("anaphylactic");
    expect(matchAllergySeverity("un poco")).toBeNull();
  });

  it("reads a preventive and a dosing frequency", () => {
    expect(matchPreventiveKind("Desparasitación interna")).toBe("deworming");
    expect(matchPreventiveKind("pipeta antipulgas")).toBe("flea_tick");
    expect(matchMedFrequency("cada 12 hs")).toBe("every_12h");
    expect(matchMedFrequency("1 vez por día")).toBe("once_daily");
    expect(matchMedFrequency("cuando haga falta")).toBeNull();
  });
});

describe("vaccines", () => {
  it("reads the same dose however it was written", () => {
    for (const written of ["Antirrábica", "antirrabica", "RABIA", "Rabies booster", "antirrábica (ref.)"]) {
      expect(matchVaccine(written), written).toBe("rabies");
    }
  });

  it("tells the combinations apart", () => {
    expect(matchVaccine("Quíntuple")).toBe("canine_quintuple");
    expect(matchVaccine("séxtuple canina")).toBe("canine_sextuple");
    expect(matchVaccine("V8")).toBe("canine_octuple");
    expect(matchVaccine("Triple felina")).toBe("feline_triple");
  });

  it("uses the species to resolve a name that is otherwise ambiguous", () => {
    expect(matchVaccine("triple", "cat")).toBe("feline_triple");
    expect(matchVaccine("Leucemia", "cat")).toBe("feline_leukemia");
  });

  it("chooses nothing when a line holds two doses: the importer splits it, this does not pick", () => {
    expect(matchVaccine("antirrábica + quíntuple")).toBeNull();
  });

  it("chooses nothing for a name it does not know", () => {
    expect(matchVaccine("vacuna anual")).toBeNull();
    expect(matchVaccine("")).toBeNull();
  });

  it("answers what a dose protects against, which is what a required-dose check should ask", () => {
    expect(diseasesCovered("canine_quintuple")).toContain("parvovirus");
    expect(diseasesCovered("rabies")).toEqual(["rabies"]);
    expect(diseasesCovered("nope")).toEqual([]);
  });

  it("finds rabies cover whatever the dose was called, which today's letter-by-letter check cannot", () => {
    expect(coversDisease(["rabies"], "rabies")).toBe(true);
    expect(coversDisease("canine_sextuple", "parvovirus")).toBe(true);
    expect(coversDisease(["canine_quintuple"], "rabies")).toBe(false);
    expect(coversDisease([], "rabies")).toBe(false);
  });
});

describe("the words a vet actually writes for a rabies dose", () => {
  // Tats's own examples. A clinic record says "rábica" as often as "antirrábica", and a search box is where an
  // owner or a vet types it with no accent at all.
  it.each([
    "Antirrábica",
    "antirrabica",
    "ANTIRRABICA",
    "rábica",
    "rabica",
    "anti-rábica",
    "anti rabica",
    "Rabia",
    "Rabies",
    "Vacuna antirrábica anual",
    "vacuna rabica",
    "antirrabica (ref.)",
  ])("reads %s as the rabies dose", (written) => {
    expect(matchVaccine(written)).toBe("rabies");
  });
});

describe("suggesting a near spelling, which is never the same as matching one", () => {
  it("offers rabies for a typo, so a vet can be asked instead of told nothing", () => {
    expect(suggestVaccine("antirravica")?.key).toBe("rabies");
    expect(suggestVaccine("antirrabicca")?.key).toBe("rabies");
    expect(suggestVaccine("rabis")?.key).toBe("rabies");
    expect(suggestVaccine("Vacuna antirravica anual")?.key).toBe("rabies");
  });

  it("offers the combined doses for the way they are mistyped", () => {
    expect(suggestVaccine("quintupe", "dog")?.key).toBe("canine_quintuple");
    expect(suggestVaccine("sextupe", "dog")?.key).toBe("canine_sextuple");
  });

  it("stays silent once the strict matcher already answers, so a caller never guesses over a known word", () => {
    expect(suggestVaccine("antirrabica")).toBeNull();
    expect(suggestVaccine("rabica")).toBeNull();
  });

  it("never guesses at a short code, where one wrong letter is a different vaccine", () => {
    // "v5" → "v6" and "kc" → "ar" are one edit apart and mean different doses.
    expect(suggestVaccine("v7", "dog")).toBeNull();
    expect(suggestVaccine("ac")).toBeNull();
    expect(suggestIn("med_frequency", "tod")).toBeNull();
  });

  it("says nothing for a word that is close to nothing we know", () => {
    expect(suggestVaccine("vacuna anual")).toBeNull();
    expect(suggestVaccine("")).toBeNull();
    expect(suggestVaccine("xyzzy")).toBeNull();
  });

  it("respects the species filter exactly as the strict matcher does", () => {
    expect(suggestVaccine("leucemya felina", "cat")?.key).toBe("feline_leukemia");
    expect(suggestVaccine("leucemya felina", "dog")).toBeNull();
  });

  it("works for the other sets too, for a search box that is not about vaccines", () => {
    expect(suggestIn("visit_type", "urgenica")?.key).toBe("emergency");
    expect(suggestIn("body_system", "dermatits")?.key).toBe("skin");
    expect(suggestIn("species", "gatto")?.key).toBe("cat");
    expect(suggestIn("species", "perro")).toBeNull();
    expect(suggestIn("not_a_set", "anything")).toBeNull();
  });

  it("reports how far off the spelling was, so a prompt can be worded honestly", () => {
    const hit = suggestVaccine("antirravica");
    expect(hit.distance).toBeGreaterThan(0);
    expect(hit.alias).toBe("antirrabica");
  });
});
