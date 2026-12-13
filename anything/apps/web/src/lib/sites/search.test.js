// @vitest-environment node
import { describe, it, expect, vi } from "vitest";

vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
import { likePattern, parseSearchParams } from "./search.js";

describe("parseSearchParams", () => {
  it("defaults to a 10-result search with no filters", () => {
    expect(parseSearchParams({})).toEqual({
      params: { q: null, types: null, lat: null, lng: null, radiusKm: null, inStock: false, area: null, adoption: false, limit: 10, freeOn: null, part: "any", atMinute: null },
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
      area: null,
      adoption: false,
      limit: 20,
      freeOn: null,
      part: "any",
      atMinute: null,
    });
    expect(parseSearchParams({ type: ["groomer"], in_stock: true }).params).toMatchObject({ types: ["groomer"], inStock: true });
    // A place in words and the adoption filter.
    expect(parseSearchParams({ area: "  Palermo  ", adoption: "1" }).params).toMatchObject({ area: "Palermo", adoption: true });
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

describe("free appointments", () => {
  const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  it("reads free_on, part_of_day and at_time", () => {
    expect(parseSearchParams({ free_on: inDays(3), part_of_day: "morning", at_time: "09:00" }).params).toMatchObject({
      freeOn: inDays(3),
      part: "morning",
      atMinute: 540,
    });
  });
  it("refuses bad dates, far or past days, unknown parts and times, and time filters without a day", () => {
    expect(parseSearchParams({ free_on: "2026-02-30" }).error).toMatch(/YYYY-MM-DD/);
    expect(parseSearchParams({ free_on: inDays(90) }).error).toMatch(/60 days/);
    expect(parseSearchParams({ free_on: inDays(-5) }).error).toMatch(/60 days/);
    expect(parseSearchParams({ free_on: inDays(1), part_of_day: "night" }).error).toMatch(/part_of_day/);
    expect(parseSearchParams({ free_on: inDays(1), at_time: "9am" }).error).toMatch(/HH:MM/);
    expect(parseSearchParams({ at_time: "09:00" }).error).toMatch(/need free_on/);
  });
});

describe("likePattern", () => {
  it("takes % and _ literally", () => {
    expect(likePattern("50%_off")).toBe("%50\\%\\_off%");
    expect(likePattern(null)).toBeNull();
  });
});
