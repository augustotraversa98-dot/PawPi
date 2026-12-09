import { parseSearchIntent, builtinProductQuery } from "./searchIntent";

// Wednesday 9 Dec 2026, 13:15 local.
const WED = new Date(2026, 11, 9, 13, 15);
const kind = (q) => parseSearchIntent(q, WED)?.kind ?? null;

describe("parseSearchIntent — what an owner typed or said", () => {
  it("a day or a time → free appointments", () => {
    expect(parseSearchIntent("walker free Monday 9am near me", WED)).toEqual({
      kind: "availability",
      date: "2026-12-14",
      to: null,
      part: "any",
      time: "09:00",
      category: "walking",
      nearMe: true,
    });
    expect(kind("veterinaria con turno el sábado a la mañana")).toBe("availability");
  });

  it("a product or stock ask → products (EN + ES)", () => {
    expect(parseSearchIntent("shops that sell collars near me", WED)).toEqual({
      kind: "product",
      query: "shops that sell collars near me",
      // the kind already matches collars ("collar" in name or category), so no extra word is required
      product: { kind: "accessories", species: null, brand: null, terms: "", nearMe: true },
    });
    expect(parseSearchIntent("food for dogs with availability now", WED).product).toMatchObject({
      kind: "food",
      species: "dog",
    });
    expect(parseSearchIntent("alimento para gatos cerca", WED).product).toMatchObject({
      kind: "food",
      species: "cat",
      nearMe: true,
    });
    expect(parseSearchIntent("where can I buy Royal Canin", WED).product.brand).toBe("royal canin");
    expect(kind("correa para perro")).toBe("product");
  });

  it("a business type → that type, near me / open now", () => {
    expect(parseSearchIntent("vets near me", WED)).toEqual({
      kind: "business",
      category: "vet",
      nearMe: true,
      openNow: false,
      terms: "",
    });
    expect(parseSearchIntent("paseadores abiertos ahora", WED)).toMatchObject({ category: "walking", openNow: true });
    // "dog" in "dog walker" is not a product ask
    expect(parseSearchIntent("dog walker near me", WED)).toMatchObject({ kind: "business", category: "walking" });
    expect(parseSearchIntent("busco una veterinaria cerca", WED)).toMatchObject({ category: "vet", nearMe: true });
    expect(parseSearchIntent("pet shop near me", WED)).toMatchObject({ kind: "business", category: "shop" });
  });

  it("a plain name stays a name search", () => {
    expect(parseSearchIntent("Happy Paws", WED)).toBeNull();
    expect(parseSearchIntent("Saturday Bakery", WED)).toBeNull();
    expect(parseSearchIntent("", WED)).toBeNull();
  });
});

describe("builtinProductQuery (stand-in for utils/productQuery until it ships)", () => {
  it("keeps the products-search contract", () => {
    expect(builtinProductQuery("dog food in stock now")).toEqual({
      kind: "food",
      species: "dog",
      brand: null,
      terms: "food",
      nearMe: false,
    });
    expect(builtinProductQuery("vets near me")).toBeNull();
  });
});
