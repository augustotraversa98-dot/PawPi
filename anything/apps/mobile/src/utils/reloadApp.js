import { DevSettings } from "react-native";
import * as Updates from "expo-updates";

// Last-resort escape from a crash loop (round-2 A-03): reload the JS bundle so the app starts
// over at the launch gate with fresh navigation state. Updates.reloadAsync works in release
// builds (expo-updates is enabled in app.json); it rejects in dev / Expo Go, where DevSettings
// does the same job. Resolves false when neither is available so the caller can stay put.
export async function reloadApp() {
  try {
    await Updates.reloadAsync();
    return true;
  } catch {
    try {
      if (typeof __DEV__ !== "undefined" && __DEV__ && DevSettings?.reload) {
        DevSettings.reload();
        return true;
      }
    } catch {
      // fall through
    }
    return false;
  }
}

export default reloadApp;
