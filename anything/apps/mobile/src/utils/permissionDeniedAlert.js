import { Alert, Linking } from "react-native";

// A refused camera / photo permission. Once Android (or iOS) stops showing the system prompt (`canAskAgain` false:
// "Don't ask again", or two refusals on Android 11+), asking again does nothing, so the alert offers the app's system
// settings instead of leaving the owner at a dead end.
export function alertPermissionDenied(permission, { title, body, cancelLabel, settingsLabel }) {
  if (permission?.canAskAgain === false) {
    Alert.alert(title, body, [
      { text: cancelLabel, style: "cancel" },
      {
        text: settingsLabel,
        onPress: () => Promise.resolve(Linking.openSettings?.()).catch(() => {}),
      },
    ]);
    return;
  }
  Alert.alert(title, body);
}
