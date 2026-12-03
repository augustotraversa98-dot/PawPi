// @vitest-environment node
//
// Step A of the admin console night run: the gate verification suite. One table of who sees what, for the gate ON and
// OFF, on both hosts, for every kind of visitor: signed out, an ordinary user, a business user and an admin. It runs the
// real middleware chain in the order __create/index.ts registers it (security headers → adminHostGate →
// adminConsoleAuth → the site), with the session reader and the admin lookup injected. A catch-all route stands for "the
// site served the page" (200 + SERVED).
import { describe, it, expect } from "vitest";
import { Hono } from "hono";
import { contextStorage } from "hono/context-storage";
import { adminHostGate } from "./adminHost.js";
import { adminConsoleAuth } from "./adminConsoleAuth.js";
import { hostAwareSecurityHeaders } from "./securityHeaders.js";

const ADMIN = "admin-console.pawpi.info";
const WWW = "www.pawpi.info";
const SERVED = "SERVED-BY-THE-SITE";
const ON = { ADMIN_CONSOLE_HOST: ADMIN, AUTH_SECRET: "matrix-secret" };
const OFF = { AUTH_SECRET: "matrix-secret" };

// sub → who. "3" is a business user (staff of a provider), who is not an admin.
const VISITORS = {
  signedOut: null,
  user: "2",
  business: "3",
  admin: "1",
};

function makeApp(env, now) {
  const app = new Hono();
  app.use(contextStorage());
  app.use("*", hostAwareSecurityHeaders({ env }));
  app.use("*", adminHostGate({ env, now }));
  app.use(
    "*",
    adminConsoleAuth({
      env,
      verifyCredentials: async () => null,
      getToken: async ({ req }) => {
        const m = /authjs\.session-token=([^;]+)/.exec(req.headers.get("cookie") ?? "");
        return m ? { sub: m[1], iat: 1 } : null;
      },
      isTokenRevoked: async () => false,
      lookupAdmin: async (sub) => ({ authUserId: sub, profileId: Number(sub), isAdmin: sub === VISITORS.admin }),
      rateLimit: async () => true,
    }),
  );
  app.all("*", (c) => c.text(SERVED));
  return app;
}

async function visit(env, host, path, who, { method = "GET", now } = {}) {
  const sub = VISITORS[who];
  const res = await makeApp(env, now).request(`https://${host}${path}`, {
    method,
    redirect: "manual",
    headers: { host, "x-forwarded-proto": "https", ...(sub ? { cookie: `__Secure-authjs.session-token=${sub}` } : {}) },
  });
  const body = await res.text();
  return { status: res.status, location: res.headers.get("location"), served: body === SERVED, res };
}

const ALL = Object.keys(VISITORS);
const PUBLIC_PAGES = ["/", "/?lang=en", "/provider", "/provider/bookings", "/privacy", "/terms", "/support", "/p/card/abc", "/account/signin", "/account/signup"];
const PUBLIC_API = ["/api/posts", "/api/pets", "/api/user-profile", "/api/providers", "/api/auth/session", "/api/auth/providers", "/api/auth/csrf"];
const PUBLIC_FILES = ["/assets/entry.client-abc.js", "/fonts/nunito.woff2", "/images/x.png", "/__manifest?p=%2F", "/favicon.png"];
const ADMIN_ONLY = ["/admin", "/admin/moderation", "/admin/anything", "/api/admin", "/api/admin/reports", "/api/admin/provider-claims", "/api/admin/moderation-summary", "/moderation", "/business-requests", "/MODERATION/", "/moderation.data"];

describe("gate ON — the public host (www)", () => {
  it.each(ADMIN_ONLY)("404s %s for every visitor, admins included", async (path) => {
    for (const who of ALL) {
      const r = await visit(ON, WWW, path, who);
      expect(r.status, `${who} ${path}`).toBe(404);
      expect(r.served).toBe(false);
    }
  });

  it("admin API POSTs are 404 too", async () => {
    for (const path of ["/api/admin/reports/1/action", "/api/admin/provider-claims/1/decision"]) {
      expect((await visit(ON, WWW, path, "admin", { method: "POST" })).status, path).toBe(404);
    }
  });

  it("the legacy /admin/moderation link redirects to the admin host only while ADMIN_LEGACY_REDIRECT_UNTIL is ahead", async () => {
    const now = () => new Date("2026-12-03T08:00:00Z");
    const open = { ...ON, ADMIN_LEGACY_REDIRECT_UNTIL: "2027-01-02" };
    const r = await visit(open, WWW, "/admin/moderation", "signedOut", { now });
    expect(r.status).toBe(302);
    expect(r.location).toBe(`https://${ADMIN}/moderation`);
    // only that path, only GET/HEAD
    expect((await visit(open, WWW, "/moderation", "signedOut", { now })).status).toBe(404);
    expect((await visit(open, WWW, "/api/admin/reports", "admin", { now })).status).toBe(404);
    expect((await visit(open, WWW, "/admin/moderation", "signedOut", { now, method: "POST" })).status).toBe(404);
    // the day it ends: 404
    const closed = { ...ON, ADMIN_LEGACY_REDIRECT_UNTIL: "2026-12-03" };
    expect((await visit(closed, WWW, "/admin/moderation", "signedOut", { now })).status).toBe(404);
  });

  it.each([...PUBLIC_PAGES, ...PUBLIC_API, ...PUBLIC_FILES])(
    "serves %s untouched to every visitor (signed out, user, business, admin)",
    async (path) => {
      for (const who of ALL) {
        const r = await visit(ON, WWW, path, who);
        expect(r.served, `${who} ${path} → ${r.status} ${r.location ?? ""}`).toBe(true);
        expect(r.res.headers.get("x-robots-tag"), path).toBeNull();
      }
    },
  );

  it("has no admin sign-in on www (it is the site's own 404 there)", async () => {
    const r = await visit(ON, WWW, "/signin", "signedOut");
    expect(r.served).toBe(true); // falls through to the site, which has no /signin page
  });
});

describe("gate ON — the admin host", () => {
  it("serves its sign-in, robots and favicon to anyone", async () => {
    for (const who of ALL) {
      const signin = await visit(ON, ADMIN, "/signin", who);
      expect([200, 303], who).toContain(signin.status); // an admin with a session skips the form
    }
    expect((await visit(ON, ADMIN, "/robots.txt", "signedOut")).status).toBe(200);
    expect((await visit(ON, ADMIN, "/favicon.png", "signedOut")).served).toBe(true);
  });

  it("serves the console pages, data and built files to an admin only", async () => {
    for (const path of ["/moderation", "/business-requests", "/moderation.data", "/assets/a.js", "/fonts/f.woff2", "/__manifest"]) {
      expect((await visit(ON, ADMIN, path, "admin")).served, path).toBe(true);
      for (const who of ["signedOut", "user", "business"]) {
        const r = await visit(ON, ADMIN, path, who);
        expect(r.served, `${who} ${path}`).toBe(false);
      }
    }
  });

  it("sends signed-out visitors to the admin sign-in, and others to 'No access'", async () => {
    const out = await visit(ON, ADMIN, "/business-requests", "signedOut");
    expect(out.status).toBe(302);
    expect(out.location).toBe("/signin?callbackUrl=%2Fbusiness-requests");
    for (const who of ["user", "business"]) {
      expect((await visit(ON, ADMIN, "/moderation", who)).status, who).toBe(403);
    }
  });

  it("passes the admin API and the session endpoints to their own checks (401/403 live in the routes)", async () => {
    for (const path of ["/api/admin/reports", "/api/admin/provider-claims", "/api/auth/session", "/api/auth/csrf"]) {
      for (const who of ALL) expect((await visit(ON, ADMIN, path, who)).served, `${who} ${path}`).toBe(true);
    }
  });

  it.each([...PUBLIC_PAGES.filter((p) => p !== "/" && p !== "/?lang=en"), ...PUBLIC_API.filter((p) => !["/api/auth/session", "/api/auth/csrf"].includes(p)), "/admin/moderation", "/api/auth/signin/google", "/api/auth/callback/credentials-signup", "/some/random/path"])(
    "404s %s for every visitor",
    async (path) => {
      for (const who of ALL) {
        const r = await visit(ON, ADMIN, path, who);
        expect(r.status, `${who} ${path}`).toBe(404);
        expect(r.served).toBe(false);
      }
    },
  );

  it("marks every answer noindex and no-store", async () => {
    for (const path of ["/signin", "/moderation", "/privacy", "/", "/robots.txt"]) {
      const r = await visit(ON, ADMIN, path, "signedOut");
      expect(r.res.headers.get("x-robots-tag"), path).toContain("noindex");
      expect(r.res.headers.get("cache-control"), path).toBe("no-store");
    }
  });
});

describe("gate OFF (ADMIN_CONSOLE_HOST unset): every host is the public site, as today", () => {
  for (const host of [WWW, ADMIN]) {
    it(`${host}: the public site, API and files are served to every visitor`, async () => {
      for (const path of [...PUBLIC_PAGES, ...PUBLIC_API, ...PUBLIC_FILES, "/api/admin/reports"]) {
        for (const who of ALL) {
          const r = await visit(OFF, host, path, who);
          expect(r.served, `${who} ${host}${path} → ${r.status}`).toBe(true);
        }
      }
    });

    it(`${host}: the console pages need an admin session (old path too); nobody is signed out`, async () => {
      for (const path of ["/moderation", "/business-requests", "/admin/moderation"]) {
        expect((await visit(OFF, host, path, "admin")).served, path).toBe(true);
        const out = await visit(OFF, host, path, "signedOut");
        expect(out.status, path).toBe(302);
        expect(out.location).toMatch(/^\/signin\?callbackUrl=/);
        for (const who of ["user", "business"]) {
          const r = await visit(OFF, host, path, who);
          expect(r.status, `${who} ${path}`).toBe(403);
          expect(r.res.headers.getSetCookie()).toEqual([]);
        }
      }
    });
  }
});
