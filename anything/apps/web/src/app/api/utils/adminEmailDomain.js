// Which email domains may use the admin console (owner decision 2026-12-10: "for a start, only pawpi.info").
//
//   ADMIN_EMAIL_DOMAINS = "pawpi.info"            (comma separated; exact domain match, case-insensitive)
//
// Unset or empty = no domain rule (every admin account works, as before), so setting it is a switch: turn it on only
// after an admin account with an address on that domain exists, or the console locks everyone out. With it set, an admin
// whose sign-in email is on another domain is treated exactly like a non-admin: "No access" on the admin sign-in, the
// session is refused on the console pages, and /api/admin/* answers 403. Subdomains do not count ("x@mail.pawpi.info" is
// refused for "pawpi.info").

/** The allowed domains, lower case, or [] (no rule). Read on every call, so a redeploy decides. */
export function adminEmailDomains(env = process.env) {
  return String(env.ADMIN_EMAIL_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d));
}

/** Whether `email` may use the console. true when no rule is set; false for a missing or malformed address under a rule. */
export function adminEmailAllowed(email, env = process.env) {
  const domains = adminEmailDomains(env);
  if (domains.length === 0) return true;
  const value = typeof email === "string" ? email.trim().toLowerCase() : "";
  const at = value.lastIndexOf("@");
  if (at < 1 || at !== value.indexOf("@")) return false;
  return domains.includes(value.slice(at + 1));
}
