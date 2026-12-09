// Hand the video-consult join URL from "Join video consult" to the in-app call screen WITHOUT putting it in
// the route params (R6-1-01).
//
// Every expo-router route is also a deep link (pawpi://service/telehealth-call?joinUrl=…). When the call screen
// read the URL from its params, any link or web page could open an arbitrary page inside the app's WebView,
// which auto-grants camera + microphone to its own host (mediaCapturePermissionGrantType
// "grantIfSameHostElsePrompt"). The join URL also carries the meeting token, which does not belong in
// navigation state.
//
// Now the join flow stores the URL here (in memory, this process only) and passes an opaque key; the call screen
// only loads a URL that this app stored for that key, and only over https. A deep link has no stored URL, so it
// shows the "couldn't load the video consult" screen.

let pending = null; // { key, url }

/** Only an https URL may be loaded in the call WebView (no javascript:, file:, intent:, data:, http:). */
export function isAllowedJoinUrl(url) {
  if (typeof url !== "string") return false;
  return /^https:\/\/[^\s/?#]+/i.test(url.trim());
}

/** Store the join URL; returns the key to pass as the `call` route param (null when the URL is not allowed). */
export function storeTelehealthJoinUrl(url) {
  if (!isAllowedJoinUrl(url)) return null;
  const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  pending = { key, url: url.trim() };
  return key;
}

/** The stored join URL for this key, or null (unknown key, deep link, or app restarted). */
export function readTelehealthJoinUrl(key) {
  if (!pending || typeof key !== "string" || key !== pending.key) return null;
  return pending.url;
}

/** Test helper. */
export function __resetTelehealthHandoff() {
  pending = null;
}
