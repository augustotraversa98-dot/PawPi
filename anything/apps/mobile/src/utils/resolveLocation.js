import * as Location from "expo-location";
import { isValidCoord } from "@/utils/walkBuddies";
import { requestLocationWithRationale } from "@/utils/permissionAlert";

// Where the user is, or why we can't tell. Never a made-up place: callers show no map (or a neutral
// state) without a real position (night-run 2026-12-02 follow-up — maps used to start on New York).
//   services off → "off"; permission not granted → "denied"; anything else that yields no finite
//   coordinates (an error, null/NaN coords) → "unavailable"; a real position → "ready" + { lat, lng }.
// `prompt: false` only reads the current permission (no system dialog) — for silent re-checks.
// Pass `t` with a prompt to explain why first (H-09 in-app rationale before the system dialog).
export async function resolveLocation({ prompt = true, t } = {}) {
  try {
    if (typeof Location.hasServicesEnabledAsync === "function") {
      const enabled = await Location.hasServicesEnabledAsync();
      if (enabled === false) return { status: "off", coord: null };
    }
    let status;
    if (prompt && t) {
      status = await requestLocationWithRationale(Location, t);
    } else {
      const ask = prompt ? Location.requestForegroundPermissionsAsync : Location.getForegroundPermissionsAsync;
      ({ status } = (await ask()) || {});
    }
    if (status !== "granted") return { status: "denied", coord: null };
    const pos = await Location.getCurrentPositionAsync({});
    const lat = pos?.coords?.latitude;
    const lng = pos?.coords?.longitude;
    if (isValidCoord(lat, lng)) return { status: "ready", coord: { lat, lng } };
    return { status: "unavailable", coord: null };
  } catch {
    return { status: "unavailable", coord: null };
  }
}
