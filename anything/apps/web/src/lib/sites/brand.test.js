import { describe, it, expect } from "vitest";
import { contrastRatio, extractBrandColor, normalizeHex, textOn, tint } from "./brand.js";

describe("normalizeHex", () => {
  it("accepts 3- and 6-digit hex, with or without #, and lowercases", () => {
    expect(normalizeHex("#1A7F5A")).toBe("#1a7f5a");
    expect(normalizeHex("abc")).toBe("#aabbcc");
    expect(normalizeHex(" #ff6f61 ")).toBe("#ff6f61");
  });
  it("refuses anything else (no CSS can ride along)", () => {
    for (const bad of ["red", "#12345", "#1234567", "red; background:url(x)", "", null, 42]) expect(normalizeHex(bad)).toBeNull();
  });
});

describe("text on the business colour", () => {
  it("picks PawPi cream on dark colours and PawPi brown on light ones", () => {
    expect(textOn("#0b2e59")).toBe("#FFF7EF");
    expect(textOn("#ffe066")).toBe("#3B241B");
  });
  it("always reaches readable contrast for the chosen pair", () => {
    for (const hex of ["#0b2e59", "#ffe066", "#1a7f5a", "#ff6f61", "#8e44ad", "#00bcd4"]) {
      expect(contrastRatio(hex, textOn(hex))).toBeGreaterThanOrEqual(3);
    }
  });
  it("tints toward cream", () => {
    expect(tint("#000000", 0)).toBe("#fff7ef");
    expect(tint("#1a7f5a", 1)).toBe("#1a7f5a");
  });
});

describe("extractBrandColor", () => {
  it("uses the site's declared theme-color first", () => {
    const html = `<head><meta name="theme-color" content="#2E7D32"><style>a{color:#ff0000}a{color:#ff0000}</style></head>`;
    expect(extractBrandColor(html)).toBe("#2e7d32");
  });
  it("skips a neutral theme-color and falls back to the most used colour in its styles", () => {
    const html = `<meta name="theme-color" content="#ffffff"><style>.a{color:#0B5FA5}.b{background:#0b5fa5}.c{color:#333}.d{color:#E91E63}</style><p style="color:#0b5fa5">x</p>`;
    expect(extractBrandColor(html)).toBe("#0b5fa5");
  });
  it("finds nothing on a black-and-white page or a single stray colour", () => {
    expect(extractBrandColor(`<style>body{color:#222;background:#fff}h1{color:#000}</style>`)).toBeNull();
    expect(extractBrandColor(`<style>a{color:#e91e63}</style>`)).toBeNull();
    expect(extractBrandColor("")).toBeNull();
  });
});
