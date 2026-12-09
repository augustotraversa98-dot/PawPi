import { Platform } from "react-native";
import Constants from "expo-constants";

// Can this build draw a native react-native-maps map?
//   • iOS → Apple Maps (no key needed).
//   • Android → Google Maps, which crashes the app the moment a MapView mounts unless a Maps SDK key
//     was baked into the build (app.config.js reads GOOGLE_MAPS_ANDROID_API_KEY from EAS). With no
//     key the map components render a safe "Open in Maps" fallback instead.
//   • Everything else (web) keeps its existing behaviour.
// Read at call time (not module load) so the platform/config are whatever the runtime reports.
export function mapsAvailable() {
  if (Platform.OS !== "android") return true;
  return Boolean(Constants?.expoConfig?.android?.config?.googleMaps?.apiKey);
}

export default mapsAvailable;
