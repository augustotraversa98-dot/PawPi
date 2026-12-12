import { describe, it, expect } from "vitest";
import { googleMapsUrl, appleMapsUrl } from "./mapLinks";

describe("map links", () => {
  it("point at the exact pin when there are coordinates", () => {
    expect(googleMapsUrl({ lat: -34.47, lng: -58.52, address: "x" })).toBe(
      "https://www.google.com/maps/search/?api=1&query=-34.47,-58.52",
    );
    expect(appleMapsUrl({ lat: "-34.47", lng: "-58.52", name: "Vet Krauss" })).toBe(
      "https://maps.apple.com/?ll=-34.47,-58.52&q=Vet%20Krauss",
    );
  });

  it("search the address text when there is no pin", () => {
    expect(googleMapsUrl({ address: " Av. Centenario 1200, San Isidro " })).toBe(
      "https://www.google.com/maps/search/?api=1&query=Av.%20Centenario%201200%2C%20San%20Isidro",
    );
    expect(appleMapsUrl({ lat: null, lng: null, address: "Calle 1" })).toBe(
      "https://maps.apple.com/?q=Calle%201",
    );
  });

  it("return null when there is nothing to point at", () => {
    expect(googleMapsUrl({})).toBeNull();
    expect(appleMapsUrl({ lat: "", lng: "", address: "  " })).toBeNull();
  });
});
