import { routeSpoken, searchRoute } from "./voiceRoute";

// Wednesday 9 Dec 2026, 13:15 local.
const WED = new Date(2026, 11, 9, 13, 15);
const to = (text, petNames = ["Rex", "Luna"]) => routeSpoken(text, { petNames, now: WED }).to;

describe("routeSpoken — search or Quick add, offline", () => {
  it.each([
    "vets near me",
    "grooming on Saturday",
    "appointments available tomorrow",
    "dog walkers near me",
    "dog food in stock",
    "find a groomer open now",
    "veterinarias cerca",
    "peluquería el sábado",
    "turnos disponibles mañana",
    "paseadores cerca de mi",
    "busco alimento para gatos",
    "vet near me for Rex",
  ])("search: %s", (text) => expect(to(text)).toBe("search"));

  it.each([
    "Rex ate 200 g at 8 and we walked 30 minutes",
    "remind me Rex's pill every 12 hours for 7 days",
    "rabies vaccine today, Rex weighs 12.4 kg",
    "Luna vomited twice this morning",
    "le dimos la vacuna antirrábica hoy",
    "Luna comió pollo a las 8",
    "recordame la pipeta cada mes",
    "Rex has a vet appointment tomorrow at 10",
    "Luna tiene turno con la veterinaria el sábado",
    "something I can't place",
    "",
  ])("log: %s", (text) => expect(to(text)).toBe("log"));

  it("a search carries the intent searchIntent read", () => {
    expect(routeSpoken("walker free Monday 9am near me", { now: WED })).toMatchObject({
      to: "search",
      intent: { kind: "availability", category: "walking", nearMe: true },
    });
  });

  it("searchRoute opens the full Services search with the words", () => {
    expect(searchRoute("  vets near me ")).toEqual({ pathname: "/service/discover", params: { q: "vets near me", all: "1" } });
  });
});
