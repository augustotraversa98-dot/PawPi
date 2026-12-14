// @vitest-environment node
// The opening line is kept for the rest of the day, per owner, pet, language and state of the file.
import { describe, it, expect, beforeEach } from "vitest";
import { CACHE_MAX, clearOpenings, keepOpening, openingKey, readOpening } from "./openingCache";

const base = { userId: 7, petId: 3, locale: "es", today: "2026-12-14", pet: { name: "Mango" }, topics: { rabies: null } };

beforeEach(() => clearOpenings());

describe("openingKey", () => {
  it("is the same for the same owner, pet, day, language and file", () => {
    expect(openingKey(base)).toBe(openingKey({ ...base }));
  });

  it.each([
    ["another owner", { userId: 8 }],
    ["another pet", { petId: 4 }],
    ["the other language", { locale: "en" }],
    ["the next day", { today: "2026-12-15" }],
    ["a file that changed", { topics: { rabies: "2026-01-01" } }],
    ["a renamed pet", { pet: { name: "Phoebe" } }],
  ])("changes with %s", (_name, over) => {
    expect(openingKey({ ...base, ...over })).not.toBe(openingKey(base));
  });

  it("carries no words from the file, only a hash", () => {
    expect(openingKey(base)).not.toContain("Mango");
  });

  it.each([["owner", "userId"], ["pet", "petId"], ["language", "locale"], ["day", "today"]])(
    "is null with no %s, so nothing is cached",
    (_name, field) => {
      expect(openingKey({ ...base, [field]: undefined })).toBeNull();
    },
  );
});

describe("readOpening / keepOpening", () => {
  it("gives back the line that was kept", () => {
    keepOpening(openingKey(base), "Hola Pedro, soy el agente de voz de PawPi.");
    expect(readOpening(openingKey(base))).toBe("Hola Pedro, soy el agente de voz de PawPi.");
  });

  it("is a miss once the file changes", () => {
    keepOpening(openingKey(base), "Hola Pedro");
    expect(readOpening(openingKey({ ...base, topics: { rabies: "2026-01-01" } }))).toBeNull();
  });

  it.each([
    ["no key", null, "Hola"],
    ["an empty line", "k", ""],
    ["something that is not a line", "k", { say: "Hola" }],
  ])("keeps nothing for %s", (_name, key, say) => {
    keepOpening(key, say);
    expect(readOpening(key)).toBeNull();
  });

  it("stays bounded, dropping the line used longest ago", () => {
    const first = openingKey(base);
    keepOpening(first, "Hola Pedro");
    for (let i = 0; i < CACHE_MAX; i += 1) keepOpening(`filler:${i}`, "x");
    expect(readOpening(first)).toBeNull();
    expect(readOpening(`filler:${CACHE_MAX - 1}`)).toBe("x");
  });

  it("keeps a line alive while it is still being read", () => {
    const first = openingKey(base);
    keepOpening(first, "Hola Pedro");
    for (let i = 0; i < CACHE_MAX - 1; i += 1) {
      keepOpening(`filler:${i}`, "x");
      expect(readOpening(first)).toBe("Hola Pedro");
    }
    expect(readOpening(first)).toBe("Hola Pedro");
  });
});
