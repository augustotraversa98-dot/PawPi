// Open a provider-supplied link (website / Instagram / Facebook / Google Maps) safely.
//
// Business profiles store these as free text (the server only trims them), so a value like
// "www.shop.com", "instagram.com/shop" or "@shop" is common. Linking.openURL rejects a URL with
// no scheme on Android ("Could not open URL"), which left the chip dead and raised an unhandled
// promise rejection. This adds https:// when the scheme is missing, maps a bare "@handle" to
// Instagram when asked, refuses non-web schemes (javascript:, intent:, file:), and never throws.

import { Linking } from "react-native";

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const ALLOWED_SCHEME_RE = /^(https?|mailto|tel):/i;

export function normalizeExternalUrl(raw, { instagram = false } = {}) {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;
  if (instagram && /^@[A-Za-z0-9._]+$/.test(value)) {
    return `https://www.instagram.com/${value.slice(1)}`;
  }
  if (SCHEME_RE.test(value) && !/^[^:/]+:\d/.test(value)) {
    return ALLOWED_SCHEME_RE.test(value) ? value : null;
  }
  return `https://${value.replace(/^\/+/, "")}`;
}

// Resolves true when the link was handed to the OS, false otherwise (never rejects).
export async function openExternalUrl(raw, options) {
  const url = normalizeExternalUrl(raw, options);
  if (!url) return false;
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

export default openExternalUrl;
