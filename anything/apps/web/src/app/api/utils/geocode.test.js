import { describe, it, expect, vi, beforeEach } from "vitest";
import { geocodeAddress, shortLabel, __resetGeocodeForTests } from "./geocode";

const reply = (body, ok = true) => vi.fn(async () => ({ ok, json: async () => body }));

beforeEach(() => {
  __resetGeocodeForTests();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("geocodeAddress", () => {
  it("returns the top match, rounded, with a short label, and asks Nominatim politely", async () => {
    const fetchImpl = reply([
      { lat: "-34.4708123456", lon: "-58.5286987654", display_name: "1200, Avenida Centenario, San Isidro, Buenos Aires, B1642, Argentina" },
    ]);
    const r = await geocodeAddress("Av. Centenario 1200, San Isidro", { lang: "es", fetchImpl });
    expect(r).toEqual({
      lat: -34.470812,
      lng: -58.528699,
      label: "1200, Avenida Centenario, San Isidro, Buenos Aires",
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toContain("https://nominatim.openstreetmap.org/search?");
    expect(url).toContain("accept-language=es");
    expect(url).toContain("limit=1");
    expect(init.headers["User-Agent"]).toMatch(/^PawPi\//);
  });

  it("caches answers (one upstream call per address)", async () => {
    const fetchImpl = reply([{ lat: "1", lon: "2", display_name: "A" }]);
    await geocodeAddress("Calle 1", { fetchImpl });
    await geocodeAddress("  calle   1 ", { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("returns null for no match, an error status, a network failure, or too-short input", async () => {
    expect(await geocodeAddress("Nowhere 999", { fetchImpl: reply([]) })).toBeNull();
    expect(await geocodeAddress("Calle 2", { fetchImpl: reply({}, false) })).toBeNull();
    const boom = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await geocodeAddress("Calle 3", { fetchImpl: boom })).toBeNull();
    const never = vi.fn();
    expect(await geocodeAddress("ab", { fetchImpl: never })).toBeNull();
    expect(never).not.toHaveBeenCalled();
  });

  it("rejects out-of-range coordinates instead of inventing a spot", async () => {
    expect(
      await geocodeAddress("Calle 4", { fetchImpl: reply([{ lat: "200", lon: "0" }]) }),
    ).toBeNull();
  });
});

describe("shortLabel", () => {
  it("keeps the first four parts, or falls back", () => {
    expect(shortLabel("a, b, c, d, e", "x")).toBe("a, b, c, d");
    expect(shortLabel("", "x")).toBe("x");
  });
});
