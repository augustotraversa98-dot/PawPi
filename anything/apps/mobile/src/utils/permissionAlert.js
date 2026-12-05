import { Alert, Linking } from "react-native";

// A permission the person refused: say why it is needed and offer the way back. On Android, once
// "Don't allow" is chosen twice the system dialog never shows again (canAskAgain=false), so the
// app's own Settings page is the only place to turn it back on. Works the same on iOS.
export function openAppSettings() {
  return Promise.resolve()
    .then(() => Linking.openSettings())
    .catch(() => {});
}

export function alertPermissionDenied(t, title, body) {
  Alert.alert(title, body, [
    { text: t("common.cancel"), style: "cancel" },
    { text: t("common.openSettings"), onPress: openAppSettings },
  ]);
}
