import { Alert, Linking } from "react-native";

// The ONE place for "a permission the person refused" (camera / photos / location / notifications).
// On Android, once "Don't allow" is chosen twice the system dialog never shows again (canAskAgain=false),
// so the app's own Settings page is the only place to turn it back on. Works the same on iOS.
// (utils/permissionDeniedAlert.js was merged into this file — night run 2, area I.)

// Called synchronously (right in the button press), and never throws / never rejects.
export function openAppSettings() {
  try {
    return Promise.resolve(Linking.openSettings?.())
      .then(() => undefined)
      .catch(() => undefined);
  } catch {
    return Promise.resolve(undefined);
  }
}

// Always Cancel + Open settings: for flows where the person tapped something that needs the permission.
export function alertPermissionDenied(t, title, body) {
  Alert.alert(title, body, [
    { text: t("common.cancel"), style: "cancel" },
    { text: t("common.openSettings"), onPress: openAppSettings },
  ]);
}

// Open settings only once the system prompt can no longer be shown (`canAskAgain` false); while it can,
// a plain explanation is enough (the next tap asks again). Labels are passed in by the caller.
export function alertPermissionRefused(permission, { title, body, cancelLabel, settingsLabel }) {
  if (permission?.canAskAgain === false) {
    Alert.alert(title, body, [
      { text: cancelLabel, style: "cancel" },
      { text: settingsLabel, onPress: openAppSettings },
    ]);
    return;
  }
  Alert.alert(title, body);
}

// H-09: explain WHY before the system location dialog (Android permission guidance), and offer Settings when
// the dialog can no longer appear. Resolves to the final status string ("granted" | "denied" | "undetermined").
//   • already granted            → "granted", nothing shown
//   • never asked (canAskAgain)  → in-app rationale (Not now / Continue) → system dialog on Continue
//   • blocked (canAskAgain false)→ "Location is off" with Cancel / Open settings (only when `explainBlocked`)
// Never throws: a failing permissions API resolves "denied" so a screen falls back to its no-location state.
export async function requestLocationWithRationale(Location, t, { explainBlocked = false } = {}) {
  try {
    const current = await Location.getForegroundPermissionsAsync();
    if (current?.status === "granted") return "granted";
    if (current?.canAskAgain === false) {
      if (explainBlocked) alertPermissionDenied(t, t("common.locationOffTitle"), t("common.locationOffBody"));
      return current?.status ?? "denied";
    }
    const go = await new Promise((resolve) => {
      Alert.alert(
        t("common.locationWhyTitle"),
        t("common.locationWhyBody"),
        [
          { text: t("common.notNow"), style: "cancel", onPress: () => resolve(false) },
          { text: t("common.continue"), onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      );
    });
    if (!go) return current?.status ?? "undetermined";
    const asked = await Location.requestForegroundPermissionsAsync();
    return asked?.status ?? "denied";
  } catch {
    return "denied";
  }
}
