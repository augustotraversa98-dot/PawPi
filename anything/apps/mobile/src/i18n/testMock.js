// Test helper: a react-i18next mock whose t() resolves against a REAL catalog with
// {{var}} interpolation. Screen tests can then assert real copy AND a mistyped or
// missing key fails loudly (it renders as the raw key). Usage:
//
//   jest.mock("react-i18next", () =>
//     require("@/i18n/testMock").makeReactI18nextMock());        // English
//   jest.mock("react-i18next", () =>
//     require("@/i18n/testMock").makeReactI18nextMock("es"));    // Spanish
//
// Pass "es" to prove a surface actually localizes rather than merely calling t()
// (an English-only catalog entry would pass an English-resolving test either way).
//
// Kept out of index.js so production code never pulls in the test resolver.
function makeReactI18nextMock(lang = "en") {
  const catalog =
    lang === "es" ? require("./locales/es.json") : require("./locales/en.json");
  const resolve = (k) =>
    k.split(".").reduce((o, part) => (o == null ? o : o[part]), catalog);
  return {
    useTranslation: () => ({
      t: (key, vars) => {
        let s;
        // i18next-style context (species copy): `${key}_${context}` first, falling back to the base key.
        if (vars && typeof vars.context === "string" && vars.context) {
          s = resolve(`${key}_${vars.context}`);
          if (typeof s !== "string" && typeof vars.count === "number") {
            s = resolve(`${key}_${vars.context}${vars.count === 1 ? "_one" : "_other"}`);
          }
        }
        if (typeof s !== "string") s = resolve(key);
        // i18next-style plural resolution: when vars.count is provided and the
        // base key isn't a string, try `${key}_one` / `${key}_other`.
        if (typeof s !== "string" && vars && typeof vars.count === "number") {
          const suffix = vars.count === 1 ? "_one" : "_other";
          s = resolve(key + suffix);
        }
        if (typeof s !== "string") return key;
        if (vars)
          for (const [name, val] of Object.entries(vars))
            s = s.replace(new RegExp(`{{${name}}}`, "g"), String(val));
        return s;
      },
      i18n: { language: lang },
    }),
  };
}

module.exports = { makeReactI18nextMock };
