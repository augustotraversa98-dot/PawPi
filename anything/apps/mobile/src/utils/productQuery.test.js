import { parseProductQuery } from "./productQuery";

describe("parseProductQuery", () => {
  it("Tats' example: dog food in stock near me", () => {
    expect(parseProductQuery("dog food in stock near me")).toEqual({
      kind: "food",
      species: "dog",
      brand: null,
      terms: "",
      nearMe: true,
    });
  });

  it("Spanish, with accents and punctuation", () => {
    expect(parseProductQuery("¿Dónde hay arena para gatos cerca?")).toEqual({
      kind: "litter",
      species: "cat",
      brand: null,
      terms: "",
      nearMe: true,
    });
    expect(parseProductQuery("comida para perros disponible")).toMatchObject({ kind: "food", species: "dog" });
  });

  it("a known brand without a kind", () => {
    expect(parseProductQuery("Royal Canin for my cat nearby")).toEqual({
      kind: null,
      species: "cat",
      brand: "royal canin",
      terms: "",
      nearMe: true,
    });
  });

  it("keeps the leftover product words as free text", () => {
    expect(parseProductQuery("grain free puppy food")).toMatchObject({
      kind: "food",
      species: "dog",
      terms: "grain free",
    });
  });

  it("a where-to-buy ask with an unknown product still counts", () => {
    expect(parseProductQuery("where can I buy a cooling mat for my dog")).toMatchObject({
      kind: null,
      species: "dog",
      terms: "cooling mat",
    });
  });

  it("returns null for appointment asks and plain business names", () => {
    expect(parseProductQuery("vets with appointments free next Saturday")).toBeNull();
    expect(parseProductQuery("dog food tomorrow")).toBeNull();
    expect(parseProductQuery("Veterinaria San Martín")).toBeNull();
    expect(parseProductQuery("groomer near me")).toBeNull();
    expect(parseProductQuery("")).toBeNull();
  });
});
