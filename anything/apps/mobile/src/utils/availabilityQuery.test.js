import { parseAvailabilityQuery, normalizeText } from "./availabilityQuery";

// Wednesday 9 Dec 2026, 13:15 local.
const WED = new Date(2026, 11, 9, 13, 15);
const SAT = new Date(2026, 11, 12, 10, 0);
const SUN = new Date(2026, 11, 13, 10, 0);

describe("parseAvailabilityQuery", () => {
  it("Tats' example: vets free next Saturday near me", () => {
    expect(parseAvailabilityQuery("I'm looking for vets with appointments free next Saturday near me", WED)).toEqual({
      date: "2026-12-12",
      to: null,
      part: "any",
      category: "vet",
      nearMe: true,
    });
  });

  it("Spanish, with accents and a part of day", () => {
    expect(parseAvailabilityQuery("veterinaria con turno libre el sábado a la mañana cerca", WED)).toEqual({
      date: "2026-12-12",
      to: null,
      part: "morning",
      category: "vet",
      nearMe: true,
    });
  });

  it("bare 'mañana' is tomorrow, 'pasado mañana' the day after", () => {
    expect(parseAvailabilityQuery("peluquería mañana", WED)).toMatchObject({ date: "2026-12-10", category: "grooming" });
    expect(parseAvailabilityQuery("turno pasado mañana", WED)).toMatchObject({ date: "2026-12-11", category: null });
  });

  it("today / tonight / esta tarde", () => {
    expect(parseAvailabilityQuery("groomer available today", WED)).toMatchObject({ date: "2026-12-09", part: "any" });
    expect(parseAvailabilityQuery("vet tonight", WED)).toMatchObject({ date: "2026-12-09", part: "evening" });
    expect(parseAvailabilityQuery("veterinario esta tarde", WED)).toMatchObject({ date: "2026-12-09", part: "afternoon" });
  });

  it("'next <day>' is never today; a bare day can be", () => {
    expect(parseAvailabilityQuery("vet next saturday", SAT)).toMatchObject({ date: "2026-12-19" });
    expect(parseAvailabilityQuery("vet saturday", SAT)).toMatchObject({ date: "2026-12-12" });
    expect(parseAvailabilityQuery("vet el próximo lunes", WED)).toMatchObject({ date: "2026-12-14" });
  });

  it("weekend and weeks become ranges", () => {
    expect(parseAvailabilityQuery("trainer this weekend", WED)).toMatchObject({ date: "2026-12-12", to: "2026-12-13", category: "training" });
    expect(parseAvailabilityQuery("guardería fin de semana", SUN)).toMatchObject({ date: "2026-12-13", to: null, category: "daycare" });
    expect(parseAvailabilityQuery("paseador la semana que viene", WED)).toMatchObject({ date: "2026-12-14", to: "2026-12-20", category: "walking" });
  });

  it("returns null for plain name searches", () => {
    expect(parseAvailabilityQuery("Happy Paws", WED)).toBeNull();
    expect(parseAvailabilityQuery("vets near me", WED)).toBeNull(); // no day
    expect(parseAvailabilityQuery("Saturday Bakery", WED)).toBeNull(); // a day but no ask
    expect(parseAvailabilityQuery("", WED)).toBeNull();
  });
});

describe("helpers", () => {
  it("normalizeText strips accents and punctuation", () => {
    expect(normalizeText("¡Sábado, MAÑANA!")).toBe(" sabado manana ");
  });
});
