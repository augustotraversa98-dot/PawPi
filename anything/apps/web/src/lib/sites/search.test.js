// @vitest-environment node
import { describe, it, expect, vi } from "vitest";

vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
import { likePattern, parseSearchParams } from "./search.js";

describe("parseSearchParams", () => {
  it("defaults to a 10-result search with no filters", () => {
    expect(parseSearchParams({})).toEqual({
      params: { q: null, types: null, lat: null, lng: null, radiusKm: null, inStock: false, limit: 10 },
    });
  });

  it("reads query-string and MCP shapes alike", () => {
    expect(parseSearchParams({ q: "  alimento   perro ", type: "shop,vet", lat: "-34.6", lng: "-58.4", radius_km: "5", in_stock: "1", limit: "50" }).params).toEqual({
      q: "alimento perro",
      types: ["shop", "vet"],
      lat: -34.6,
      lng: -58.4,
      radiusKm: 5,
      inStock: true,
      limit: 20,
    });
    expect(parseSearchParams({ type: ["groomer"], in_stock: true }).params).toMatchObject({ types: ["groomer"], inStock: true });
  });

  it("caps the radius and the query length", () => {
    expect(parseSearchParams({ lat: 0, lng: 0, radius_km: 5000 }).params.radiusKm).toBe(200);
    expect(parseSearchParams({ q: "x".repeat(500) }).params.q).toHaveLength(100);
  });

  it("refuses unknown types and half or impossible coordinates", () => {
    expect(parseSearchParams({ type: "zoo" }).error).toMatch(/type must be one of/);
    expect(parseSearchParams({ lat: "-34" }).error).toMatch(/together/);
    expect(parseSearchParams({ lat: 100, lng: 0 }).error).toMatch(/range/);
    expect(parseSearchParams({ radius_km: 5 }).error).toMatch(/radius_km/);
  });
});

describe("likePattern", () => {
  it("takes % and _ literally", () => {
    expect(likePattern("50%_off")).toBe("%50\\%\\_off%");
    expect(likePattern(null)).toBeNull();
  });
});
