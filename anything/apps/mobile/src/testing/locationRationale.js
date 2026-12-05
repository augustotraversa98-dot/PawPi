// Test helper for H-09 (requestLocationWithRationale in utils/permissionAlert.js). Not a test itself.
// Screens now explain WHY before the system location dialog with an in-app Alert (Not now / Continue).
// jest's Alert.alert never answers, so a suite that wants the old "system dialog" path answers the
// rationale here. Only the rationale alert is answered; every other Alert stays a recorded no-op, and
// the returned spy lets a test assert the rationale was (or was not) shown.
import { Alert } from "react-native";

const TITLES = new Set([
  "common.locationWhyTitle",
  require("@/i18n/locales/en.json").common.locationWhyTitle,
  require("@/i18n/locales/es.json").common.locationWhyTitle,
]);

export const isLocationRationale = (title) => TITLES.has(title);

// answer: "continue" → the system dialog is asked next; "notNow" → it is not.
export function answerLocationRationale(answer = "continue") {
  const spy = jest.spyOn(Alert, "alert");
  spy.mockClear(); // spyOn re-uses an existing spy: start each test with no recorded calls
  return spy.mockImplementation((title, _body, buttons) => {
    if (!isLocationRationale(title)) return;
    const button = answer === "continue" ? buttons?.[1] : buttons?.[0];
    button?.onPress?.();
  });
}
