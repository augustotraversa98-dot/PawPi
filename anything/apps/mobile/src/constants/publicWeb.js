// The public web address for links people PRINT or SHARE: the pet tag QR (/p/tag/…) and the emergency card
// link (/p/card/…). A printed tag lives for years, so it must carry PawPi's own domain, not the API host the
// app happens to talk to: a simulator/dev run pointed at the Railway backend printed
// "https://pawpi-production.up.railway.app/p/tag/…" on the QR. Those old QRs keep working, because the same
// web service still answers on the Railway address; new ones use www.pawpi.info.
//
// EXPO_PUBLIC_PUBLIC_WEB_URL overrides it (e.g. a staging site). Only an http(s) value is used.

export const DEFAULT_PUBLIC_WEB_URL = "https://www.pawpi.info";

export function resolvePublicWebBase(value = process.env.EXPO_PUBLIC_PUBLIC_WEB_URL) {
  const configured = String(value ?? "").trim();
  if (/^https?:\/\/[^/\s]+/i.test(configured)) return configured.replace(/\/+$/, "");
  return DEFAULT_PUBLIC_WEB_URL;
}

export const PUBLIC_WEB_BASE = resolvePublicWebBase();
