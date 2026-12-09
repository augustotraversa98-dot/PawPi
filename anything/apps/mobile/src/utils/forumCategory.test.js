import { forumCategoryKey, forumCategoryLabel } from "./forumCategory";
import en from "../i18n/locales/en.json";
import es from "../i18n/locales/es.json";

// A t() that reads the real locale files and, like i18next, answers the key itself when it is missing.
const tFor = (dict) => (key) => key.split(".").reduce((o, k) => (o == null ? o : o[k]), dict) ?? key;

describe("forum categories", () => {
  it("maps English, Spanish and other spellings to the stored key", () => {
    expect(forumCategoryKey("Health")).toBe("Health");
    expect(forumCategoryKey("Salud")).toBe("Health");
    expect(forumCategoryKey(" salud ")).toBe("Health");
    expect(forumCategoryKey("Alimentación")).toBe("Food");
    expect(forumCategoryKey("Comportamiento")).toBe("Behavior");
    expect(forumCategoryKey("Entrenamiento")).toBe("Training");
    expect(forumCategoryKey("Gatos")).toBeNull();
    expect(forumCategoryKey("")).toBeNull();
  });

  // The Community list showed the raw key "community.category.Salud".
  it("never shows a raw i18n key", () => {
    expect(forumCategoryLabel("Salud", tFor(en))).toBe("Health");
    expect(forumCategoryLabel("Salud", tFor(es))).toBe("Salud");
    expect(forumCategoryLabel("Health", tFor(es))).toBe("Salud");
    expect(forumCategoryLabel("Gatos", tFor(en))).toBe("Gatos");
    expect(forumCategoryLabel(null, tFor(en))).toBe("General");
    for (const value of ["Salud", "Comida", "behavior", "Gatos", ""]) {
      expect(forumCategoryLabel(value, tFor(en))).not.toMatch(/^community\./);
    }
  });
});
