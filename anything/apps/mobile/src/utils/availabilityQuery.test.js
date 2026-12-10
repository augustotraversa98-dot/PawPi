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
      time: null,
      category: "vet",
      nearMe: true,
    });
  });

  it("Spanish, with accents and a part of day", () => {
    expect(parseAvailabilityQuery("veterinaria con turno libre el sábado a la mañana cerca", WED)).toEqual({
      date: "2026-12-12",
      to: null,
      part: "morning",
      time: null,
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

  it("Tats' example: walker free Monday 9am near me (EN + ES, spoken or typed)", () => {
    expect(parseAvailabilityQuery("walker free Monday 9am near me", WED)).toEqual({
      date: "2026-12-14",
      to: null,
      part: "any",
      time: "09:00",
      category: "walking",
      nearMe: true,
    });
    expect(parseAvailabilityQuery("paseador libre el lunes a las 9 cerca", WED)).toMatchObject({
      date: "2026-12-14",
      time: "09:00",
      category: "walking",
      nearMe: true,
    });
  });

  it("reads clock times the way people say them", () => {
    const at = (q, now = WED) => parseAvailabilityQuery(q, now)?.time;
    expect(at("vet monday at 9:30")).toBe("09:30");
    expect(at("vet monday 9 30 am")).toBe("09:30");
    expect(at("vet monday at 3")).toBe("15:00"); // a bare 1-7 is the afternoon
    expect(at("vet monday at 3pm")).toBe("15:00");
    expect(at("vet lunes 9 de la noche")).toBe("21:00");
    expect(at("vet lunes 9 de la mañana")).toBe("09:00");
    expect(at("peluquería mañana a las 10 y media")).toBe("10:30");
    expect(at("groomer tomorrow at noon")).toBe("12:00");
    expect(at("vet on monday at nine")).toBe("09:00");
    expect(at("vet tonight at 8")).toBe("20:00");
    expect(at("2 dogs walker saturday at 9")).toBe("09:00"); // the 2 is not a time
    expect(at("vet saturday 5 km")).toBeNull();
  });

  it("a time without a day is today, or tomorrow once that hour has passed", () => {
    expect(parseAvailabilityQuery("walker at 6pm", WED)).toMatchObject({ date: "2026-12-09", time: "18:00" });
    expect(parseAvailabilityQuery("walker at 9am", WED)).toMatchObject({ date: "2026-12-10", time: "09:00" });
  });

  it("free appointments of a business type, no day → the coming week", () => {
    expect(parseAvailabilityQuery("walkers with free appointments", WED)).toMatchObject({
      date: "2026-12-09",
      to: "2026-12-15",
      category: "walking",
    });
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
