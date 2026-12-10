import { describe, it, expect } from "vitest";
import { adminEmailAllowed, adminEmailDomains } from "./adminEmailDomain";

describe("adminEmailDomain", () => {
  it("unset or empty = no rule, every address passes", () => {
    expect(adminEmailDomains({})).toEqual([]);
    expect(adminEmailAllowed("someone@gmail.com", {})).toBe(true);
    expect(adminEmailAllowed("someone@gmail.com", { ADMIN_EMAIL_DOMAINS: " " })).toBe(true);
  });

  it("exact domain, any case; a subdomain, a look-alike or a missing address is refused", () => {
    const env = { ADMIN_EMAIL_DOMAINS: "pawpi.info, @Example.org" };
    expect(adminEmailDomains(env)).toEqual(["pawpi.info", "example.org"]);
    expect(adminEmailAllowed("Tats@PawPi.info", env)).toBe(true);
    expect(adminEmailAllowed("a@example.org", env)).toBe(true);
    expect(adminEmailAllowed("a@mail.pawpi.info", env)).toBe(false);
    expect(adminEmailAllowed("a@pawpi.info.evil.com", env)).toBe(false);
    expect(adminEmailAllowed("a@gmail.com", env)).toBe(false);
    expect(adminEmailAllowed("a@b@pawpi.info", env)).toBe(false);
    expect(adminEmailAllowed(null, env)).toBe(false);
    expect(adminEmailAllowed("", env)).toBe(false);
  });
});
