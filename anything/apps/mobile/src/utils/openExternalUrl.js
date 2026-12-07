// Open a provider-supplied link (website / Instagram / Facebook / Google Maps) safely.
//
// Business profiles store these as free text (the server only trims them), so a value like
// "www.shop.com", "instagram.com/shop" or "@shop" is common. Linking.openURL rejects a URL with
// no scheme on Android ("Could not open URL"), which left the chip dead and raised an unhandled
// promise rejection. This adds https:// when the scheme is missing, maps a bare "@handle" to
// Instagram when asked, refuses non-web schemes (javascript:, intent:, file:), and never throws.

import { Alert, Linking } from "react-native";
import { translate } from "@/utils/appAlert";

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const ALLOWED_SCHEME_RE = /^(https?|mailto|tel):/i;

export function normalizeExternalUrl(raw, { instagram = false } = {}) {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;
  if (instagram && /^@[A-Za-z0-9._]+$/.test(value)) {
    return `https://www.instagram.com/${value.slice(1)}`;
  }
  // A bare Instagram handle typed without "@" ("pawshop") is not a website: "https://pawshop" went
  // nowhere. A dotted value ("shop.com.ar") stays a web address.
  if (instagram && /^[A-Za-z0-9_]+$/.test(value)) {
    return `https://www.instagram.com/${value}`;
  }
  // "host:8080" has no scheme, but "tel:1155554444" does (R6-3-04: it used to become https://tel:1155554444).
  if (SCHEME_RE.test(value) && (/^tel:/i.test(value) || !/^[^:/]+:\d/.test(value))) {
    return ALLOWED_SCHEME_RE.test(value) ? value : null;
  }
  return `https://${value.replace(/^\/+/, "")}`;
}

// Resolves true when the link was handed to the OS, false otherwise (never rejects). A link that
// cannot be opened says so (app language) instead of a chip that silently does nothing; pass
// `{ silent: true }` to handle the false yourself.
export async function openExternalUrl(raw, options = {}) {
  const url = normalizeExternalUrl(raw, options);
  if (url) {
    try {
      await Linking.openURL(url);
      return true;
    } catch {
      // fall through to the message below
    }
  }
  if (!options?.silent) {
    Alert.alert(translate("leftoverUi.linkOpenError", "Couldn't open this link."));
  }
  return false;
}

// Hand a URL the app built itself (maps directions, a checkout page, mailto:, tel:) to the OS as-is. Resolves true
// when the OS took it, false otherwise (never rejects). When no app can open it (no mail account, no phone app, no
// Maps / browser) the person gets a message in the app language instead of a tap that does nothing; `value` (the
// email address or phone number) is shown with it so it can still be copied by hand (R6-3-03).
export async function openUrlOrAlert(url, { value } = {}) {
  if (typeof url === "string" && url.trim()) {
    try {
      await Linking.openURL(url.trim());
      return true;
    } catch {
      // fall through to the message below
    }
  }
  Alert.alert(translate("leftoverUi.linkOpenError", "Couldn't open this link."), value ? String(value) : undefined);
  return false;
}

export default openExternalUrl;
