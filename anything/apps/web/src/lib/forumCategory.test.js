import { describe, expect, it } from "vitest";
import { forumCategoryKey, forumCategorySpellings, normalizeForumCategory } from "./forumCategory";

describe("forum categories (server)", () => {
  // A thread stored as "Salud" showed the raw key "community.category.Salud" in the app.
  it("stores Spanish and other spellings as the app's key", () => {
    expect(normalizeForumCategory("Salud")).toBe("Health");
    expect(normalizeForumCategory(" comida ")).toBe("Food");
    expect(normalizeForumCategory("Alimentación")).toBe("Food");
    expect(normalizeForumCategory("Conducta")).toBe("Behavior");
    expect(normalizeForumCategory("Training")).toBe("Training");
    expect(normalizeForumCategory("")).toBe("General");
    expect(normalizeForumCategory(undefined)).toBe("General");
    expect(normalizeForumCategory("Gatos")).toBe("Gatos");
    expect(normalizeForumCategory("x".repeat(80))).toHaveLength(40);
    expect(forumCategoryKey("nope")).toBeNull();
  });

  it("filters a category by every stored spelling, lowercased", () => {
    expect(forumCategorySpellings("Health").sort()).toEqual(["health", "salud"]);
    expect(forumCategorySpellings("Salud")).toContain("health");
    expect(forumCategorySpellings("Food")).toEqual(expect.arrayContaining(["food", "comida", "alimentación"]));
    expect(forumCategorySpellings("Gatos")).toEqual(["gatos"]);
  });
});
