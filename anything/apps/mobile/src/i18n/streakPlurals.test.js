import i18next from "i18next";
import en from "./locales/en.json";
import es from "./locales/es.json";

// QA night 2026-12-05 (Android device, Tus perros 🏡): a 1-day streak read "racha de 1 días".
// The streak strings that can show a count of 1 carry a `_one` form in both languages; any other
// count falls back to the base (plural) string.
const make = async (lng) => {
  const i = i18next.createInstance();
  await i.init({ lng, resources: { en: { translation: en }, es: { translation: es } } });
  return i.t.bind(i);
};

test.each([
  ["es", "household.streakDays", 1, "racha de 1 día 🔥"],
  ["es", "household.streakDays", 3, "racha de 3 días 🔥"],
  ["es", "household.familyStreakActive", 1, "1 día con el aro de todas las mascotas cerrado 🔥"],
  ["es", "household.familyStreakActive", 2, "2 días con el aro de todas las mascotas cerrado 🔥"],
  ["es", "engageNotif.streakSaveBody", 1, "Cerrá el anillo y mantené tu racha de 1 día 🔥"],
  ["en", "household.familyStreakActive", 1, "1 day with every pet's ring closed 🔥"],
  ["en", "household.familyStreakActive", 5, "5 days with every pet's ring closed 🔥"],
  ["en", "household.streakDays", 1, "1-day streak 🔥"],
])("%s %s count=%i", async (lng, key, count, expected) => {
  const t = await make(lng);
  expect(t(key, { count })).toBe(expected);
});

test("the people-search placeholder is short enough for one line at 360dp in Spanish", () => {
  expect(es.petSharing.searchPlaceholder).toBe("Buscá por nombre o @usuario");
  expect(es.petSharing.searchPlaceholder.length).toBeLessThanOrEqual(en.petSharing.searchPlaceholder.length);
});
