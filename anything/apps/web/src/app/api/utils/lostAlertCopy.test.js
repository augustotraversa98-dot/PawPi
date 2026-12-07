import { describe, it, expect } from "vitest";
import { lostAlertBody, sightingBody, toLocale } from "./lostAlertCopy.js";

describe("lost-pet bell copy", () => {
  it("writes the follower alert in Spanish by default", () => {
    expect(lostAlertBody("es", { petName: "Rex", area: "Palermo" })).toBe("Rex se perdió cerca de Palermo. ¡Prestá atención!");
    expect(lostAlertBody(null, { petName: "Rex" })).toBe("Rex se perdió. ¡Prestá atención!");
  });
  it("keeps the English sentence for English readers", () => {
    expect(lostAlertBody("en", { petName: "Rex", area: "Palermo" })).toBe("Rex is missing near Palermo. Keep an eye out!");
  });
  it("never prints a blank name", () => {
    expect(lostAlertBody("es", { petName: "  " })).toMatch(/^Una mascota que seguís se perdió/);
  });
  it("localizes the sighting alert", () => {
    expect(sightingBody("es")).toBe("Alguien reportó haber visto a tu mascota perdida");
    expect(sightingBody("en")).toBe("New sighting reported for your lost pet");
  });
  it("maps anything but 'en' to Spanish", () => {
    expect(toLocale("en")).toBe("en");
    expect(toLocale("pt")).toBe("es");
    expect(toLocale(undefined)).toBe("es");
  });
});
