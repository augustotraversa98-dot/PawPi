// Blocks a business name that impersonates PawPi itself (the platform operator), so an owner who
// receives a request/invite/notification from "PawPi Support" or "PawPi Official" can trust that it
// never came from another user's business profile — only from the real app.
//
// Scoped narrowly: this does NOT dedupe against other real clinics' names (a bigger product decision —
// what counts as a clash, false positives for legitimately similar local business names) — just the
// platform's own name, which is unambiguous.

const SUSPICIOUS_SUFFIXES = [
  "support",
  "official",
  "team",
  "staff",
  "help",
  "admin",
  "security",
  "verified",
  "verification",
  "service",
  "services",
];

// Letters only, lowercased — catches spacing/punctuation tricks ("Paw Pi", "P.a.w.P.i", "PAW-PI").
const normalize = (text) => String(text || "").toLowerCase().replace(/[^a-z]/g, "");

export function isPawpiImpersonation(name) {
  const normalized = normalize(name);
  if (!normalized) return false;
  if (normalized === "pawpi") return true;
  if (normalized.startsWith("pawpi")) {
    const rest = normalized.slice("pawpi".length);
    return SUSPICIOUS_SUFFIXES.some((suffix) => rest === suffix);
  }
  return false;
}
