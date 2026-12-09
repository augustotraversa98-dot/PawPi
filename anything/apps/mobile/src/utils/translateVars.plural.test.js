// R2-J-13: the calendar batch-add message uses _one / _other plural keys, so one added walk reads
// "1 walk block" / "Agregamos 1 bloque" (was "1 walk blocks" / "Agregamos 1 bloques"). Real i18next.
import i18n from "@/i18n";
import { translateVars } from "./translateVars";

afterAll(() => i18n.changeLanguage("en"));

test.each([
  ["en", 1, "1 walk block added to your calendar."],
  ["en", 3, "3 walk blocks added to your calendar."],
  ["es", 1, "Agregamos 1 bloque de paseo a tu calendario."],
  ["es", 3, "Agregamos 3 bloques de paseo a tu calendario."],
])("%s, count %i", async (lang, count, expected) => {
  await i18n.changeLanguage(lang);
  expect(translateVars("permissionAlerts.addedWalksBody", { count }, "fallback")).toBe(expected);
});
