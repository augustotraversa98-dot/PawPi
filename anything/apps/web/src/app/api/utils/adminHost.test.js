// @vitest-environment node
import { describe, it, expect } from "vitest";
import { Hono } from "hono";
import { contextStorage } from "hono/context-storage";
import {
  adminHostGate,
  adminHostFromEnv,
  adminConsoleUrl,
  isAdminHostRequest,
  isAdminPath,
  isAdminHostAllowedPath,
  normalizeRequestPath,
  ADMIN_PAGE_PATHS,
} from "./adminHost.js";
import { adminConsoleSecurityHeaders, hostAwareSecurityHeaders } from "./securityHeaders.js";

const ADMIN = "admin-console.pawpi.info";
const WWW = "www.pawpi.info";
const ENV = { ADMIN_CONSOLE_HOST: ADMIN };

// The same order as __create/index.ts: contextStorage, the host-aware security headers, then the gate, then the routes.
function makeApp(env) {
  const app = new Hono();
  app.use(contextStorage());
  app.use("*", hostAwareSecurityHeaders({ env }));
  app.use("*", adminHostGate({ env }));
  app.all("*", (c) => c.json({ served: c.req.path }));
  return app;
}

const get = (env, host, path, init = {}) =>
  makeApp(env).request(`https://${host}${path}`, { ...init, headers: { host, ...(init.headers ?? {}) } });

describe("adminHostFromEnv / adminConsoleUrl", () => {
  it("is empty (gate off) when ADMIN_CONSOLE_HOST is unset or blank", () => {
    expect(adminHostFromEnv({})).toBe("");
    expect(adminHostFromEnv({ ADMIN_CONSOLE_HOST: "  " })).toBe("");
    expect(adminConsoleUrl({})).toBe("");
  });

  it("lower-cases, trims, drops a scheme, path and trailing dot", () => {
    expect(adminHostFromEnv({ ADMIN_CONSOLE_HOST: " Admin-Console.PawPi.info " })).toBe(ADMIN);
    expect(adminHostFromEnv({ ADMIN_CONSOLE_HOST: `https://${ADMIN}/moderation` })).toBe(ADMIN);
    expect(adminHostFromEnv({ ADMIN_CONSOLE_HOST: `${ADMIN}.` })).toBe(ADMIN);
    expect(adminHostFromEnv({ ADMIN_CONSOLE_HOST: "admin.localhost:4000" })).toBe("admin.localhost:4000");
  });

  it("builds the console URL from ADMIN_CONSOLE_URL, else from the host", () => {
    expect(adminConsoleUrl({ ADMIN_CONSOLE_URL: `https://${ADMIN}/` })).toBe(`https://${ADMIN}`);
    expect(adminConsoleUrl({ ADMIN_CONSOLE_HOST: ADMIN })).toBe(`https://${ADMIN}`);
    expect(adminConsoleUrl({ ADMIN_CONSOLE_HOST: "admin.localhost:4000" })).toBe("http://admin.localhost:4000");
  });
});

describe("isAdminHostRequest", () => {
  it("matches the Host header exactly (case-insensitive) and nothing else", () => {
    expect(isAdminHostRequest(ADMIN, ENV)).toBe(true);
    expect(isAdminHostRequest(ADMIN.toUpperCase(), ENV)).toBe(true);
    expect(isAdminHostRequest(WWW, ENV)).toBe(false);
    expect(isAdminHostRequest(`evil.${ADMIN}`, ENV)).toBe(false);
    expect(isAdminHostRequest(`${ADMIN}.evil.example`, ENV)).toBe(false);
    expect(isAdminHostRequest(undefined, ENV)).toBe(false);
  });

  it("is never true while the gate is off", () => {
    expect(isAdminHostRequest(ADMIN, {})).toBe(false);
  });
});

describe("normalizeRequestPath", () => {
  it.each([
    ["/admin/moderation", "/admin/moderation"],
    ["/ADMIN/Moderation/", "/admin/moderation"],
    ["//admin//moderation", "/admin/moderation"],
    ["/%61dmin/moderation", "/admin/moderation"],
    ["/api/%41dmin/reports", "/api/admin/reports"],
    ["/foo/../admin/moderation", "/admin/moderation"],
    ["/foo/%2e%2e/admin/moderation", "/admin/moderation"],
    ["/admin%2Fmoderation", "/admin/moderation"],
    ["/moderation.data", "/moderation"],
    ["/", "/"],
    ["", "/"],
  ])("%s -> %s", (raw, expected) => {
    expect(normalizeRequestPath(raw)).toBe(expected);
  });

  it("does not throw on a malformed escape", () => {
    expect(() => normalizeRequestPath("/admin/%E0%A4%A")).not.toThrow();
  });
});

describe("isAdminPath (what the public host must not serve)", () => {
  it.each([
    "/admin",
    "/admin/moderation",
    "/ADMIN/moderation/",
    "/api/admin",
    "/api/admin/reports",
    "/api/admin/provider-claims/5/decision",
    "/api/Admin/moderation-summary",
    "/%61pi/admin/reports",
    ...ADMIN_PAGE_PATHS,
    "/moderation.data",
  ])("%s is an admin path", (path) => {
    expect(isAdminPath(path)).toBe(true);
  });

  it.each(["/", "/privacy", "/provider", "/administrator", "/api/administrator", "/api/posts", "/moderation-policy"])(
    "%s is not",
    (path) => {
      expect(isAdminPath(path)).toBe(false);
    },
  );
});

describe("isAdminHostAllowedPath (the only things the admin host serves)", () => {
  it.each([
    "/moderation",
    "/moderation.data",
    "/business-requests",
    "/api/admin/reports",
    "/api/admin/reports/3/action",
    "/api/admin/provider-claims",
    "/api/auth/csrf",
    "/api/auth/session",
    "/api/auth/signout",
    "/signin",
    "/signout",
    "/assets/entry.client-abc.js",
    "/fonts/nunito.woff2",
    "/favicon.png",
    "/__manifest",
  ])("%s is allowed", (path) => {
    expect(isAdminHostAllowedPath(path)).toBe(true);
  });

  it.each([
    "/privacy",
    "/terms",
    "/provider",
    "/provider/pets/1",
    "/p/card/abc",
    "/api/posts",
    "/api/health/deep",
    "/api/auth/token",
    "/api/auth/mobile-start",
    "/api/auth/expo-web-success",
    "/account/signup",
    "/account/reset-password",
    "/admin/moderation",
    "/api/pets",
    // The admin host has its own sign-in: no business sign-in page, no social sign-in, no sign-up, no providers list.
    "/account/signin",
    "/account/logout",
    "/api/auth/providers",
    "/api/auth/signin/google",
    "/api/auth/signin/apple-business-web",
    "/api/auth/callback/google",
    "/api/auth/callback/apple-native",
    "/api/auth/callback/credentials-signin",
    "/api/auth/callback/credentials-signup",
    "/api/auth/signin/credentials-signin",
    "/api/auth/error",
  ])("%s is not", (path) => {
    expect(isAdminHostAllowedPath(path)).toBe(false);
  });
});

describe("adminHostGate — the public host (www)", () => {
  it.each([
    "/admin/moderation",
    "/admin",
    "/ADMIN/moderation",
    "/moderation",
    "/business-requests",
    "/moderation.data",
  ])("answers 404 for the page %s", async (path) => {
    const res = await get(ENV, WWW, path);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not Found");
  });

  it.each([
    "/api/admin/reports",
    "/api/admin/reports/1/action",
    "/api/admin/provider-claims",
    "/api/admin/provider-claims/1/decision",
    "/api/admin/moderation-summary",
    "/api/%61dmin/reports",
    "/api/Admin/reports",
  ])("answers a JSON 404 for the API %s, whatever the method", async (path) => {
    for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
      const res = await get(ENV, WWW, path, { method });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
    }
  });

  it("still serves everything else", async () => {
    for (const path of ["/", "/privacy", "/provider", "/api/posts", "/api/auth/session", "/account/signin"]) {
      const res = await get(ENV, WWW, path);
      expect(res.status, path).toBe(200);
    }
  });

  it("treats a request without a Host header as the public site (never as the admin host)", async () => {
    const res = await makeApp(ENV).request("https://x.example/api/admin/reports");
    expect(res.status).toBe(404);
  });

  it("does not trust X-Forwarded-Host to claim the admin host", async () => {
    const res = await get(ENV, WWW, "/api/admin/reports", { headers: { "x-forwarded-host": ADMIN } });
    expect(res.status).toBe(404);
  });

  it("sends the usual public security headers, not the admin ones", async () => {
    const res = await get(ENV, WWW, "/privacy");
    expect(res.headers.get("x-robots-tag")).toBeNull();
    expect(res.headers.get("content-security-policy")).toContain("connect-src 'self' https:");
  });
});

describe("adminHostGate — the admin host", () => {
  it.each([
    "/privacy",
    "/terms",
    "/support",
    "/provider",
    "/p/card/abc",
    "/api/posts",
    "/api/pets",
    "/api/auth/token",
    "/account/signup",
    "/admin/moderation",
    "/some/random/path",
  ])("answers 404 for %s", async (path) => {
    const res = await get(ENV, ADMIN, path);
    expect(res.status).toBe(404);
  });

  it.each([
    "/moderation",
    "/business-requests",
    "/api/admin/reports",
    "/api/admin/provider-claims",
    "/api/auth/session",
    "/signin",
    "/assets/app.js",
  ])("serves %s", async (path) => {
    const res = await get(ENV, ADMIN, path);
    expect(res.status).toBe(200);
  });

  it("sends / on to the moderation queue", async () => {
    const res = await get(ENV, ADMIN, "/", { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/moderation");
  });

  it("answers robots.txt with Disallow: / and nothing else", async () => {
    const res = await get(ENV, ADMIN, "/robots.txt");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(await res.text()).toBe("User-agent: *\nDisallow: /\n");
  });

  it("marks every response noindex, including the 404s and the redirect", async () => {
    for (const path of ["/moderation", "/privacy", "/", "/robots.txt", "/api/admin/reports"]) {
      const res = await get(ENV, ADMIN, path, { redirect: "manual" });
      expect(res.headers.get("x-robots-tag"), path).toBe("noindex, nofollow, noarchive, nosnippet");
    }
  });

  it("is never cached (pages and API), except hashed assets keep their own caching", async () => {
    expect((await get(ENV, ADMIN, "/moderation")).headers.get("cache-control")).toBe("no-store");
    expect((await get(ENV, ADMIN, "/api/admin/reports")).headers.get("cache-control")).toBe("no-store");
    expect((await get(ENV, ADMIN, "/privacy")).headers.get("cache-control")).toBe("no-store");

    const app = new Hono();
    app.use("*", adminHostGate({ env: ENV }));
    app.get("/assets/x.js", (c) => c.body("x", 200, { "cache-control": "public, max-age=31536000, immutable" }));
    const res = await app.request(`https://${ADMIN}/assets/x.js`, { headers: { host: ADMIN } });
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  it("serves the strict admin CSP: no https: connect-src, no third-party scripts, no form posts elsewhere", async () => {
    const res = await get(ENV, ADMIN, "/moderation");
    const csp = res.headers.get("content-security-policy");
    const directive = (name) =>
      csp
        .split(";")
        .map((p) => p.trim())
        .find((p) => p === name || p.startsWith(`${name} `));
    expect(directive("default-src")).toBe("default-src 'none'");
    expect(directive("connect-src")).toBe("connect-src 'self'");
    expect(directive("form-action")).toBe("form-action 'self'");
    expect(directive("frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directive("base-uri")).toBe("base-uri 'none'");
    expect(directive("object-src")).toBe("object-src 'none'");
    expect(directive("script-src")).toMatch(/^script-src 'self' 'nonce-[^']+'$/);
    expect(csp).not.toContain("google");
    expect(csp).not.toContain("unsafe-eval");
    expect(directive("script-src")).not.toContain("unsafe-inline");
  });
});

describe("adminHostGate — the legacy /admin/moderation redirect (links in old alert emails)", () => {
  const NOW = new Date("2026-12-10T12:00:00Z");
  const withRedirect = (until) => ({ ...ENV, ADMIN_LEGACY_REDIRECT_UNTIL: until });
  const redirectApp = (env) => {
    const app = new Hono();
    app.use("*", adminHostGate({ env, now: () => NOW }));
    app.all("*", (c) => c.json({ served: c.req.path }));
    return app;
  };
  const hit = (env, path, init = {}) =>
    redirectApp(env).request(`https://${WWW}${path}`, { redirect: "manual", ...init, headers: { host: WWW } });

  it("is off by default: 404 like every other admin route", async () => {
    expect((await hit(ENV, "/admin/moderation")).status).toBe(404);
  });

  it("sends exactly /admin/moderation to the admin host's /moderation until the date, then 404s", async () => {
    const res = await hit(withRedirect("2027-01-09"), "/admin/moderation");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`https://${ADMIN}/moderation`);
    expect((await hit(withRedirect("2026-12-10"), "/admin/moderation")).status).toBe(404); // the date is the first day without it
    expect((await hit(withRedirect("2026-12-01"), "/admin/moderation")).status).toBe(404);
  });

  it("matches the path the way the router does (case, trailing slash) but never passes the query on", async () => {
    for (const path of ["/Admin/Moderation/", "/admin/moderation?next=https://evil.example", "//admin/moderation"]) {
      const res = await hit(withRedirect("2027-01-09"), path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get("location")).toBe(`https://${ADMIN}/moderation`);
    }
  });

  it("is only for GET and HEAD, and only for that one path", async () => {
    const on = withRedirect("2027-01-09");
    for (const method of ["POST", "PUT", "DELETE"]) {
      expect((await hit(on, "/admin/moderation", { method })).status, method).toBe(404);
    }
    for (const path of ["/admin", "/admin/other", "/admin/moderation/x", "/moderation", "/api/admin/reports", "/business-requests"]) {
      expect((await hit(on, path)).status, path).toBe(404);
    }
  });

  it("ignores a missing, malformed or non-date value, and never builds the target from the request", async () => {
    for (const until of ["", "soon", "2027-13-45", "1"]) {
      expect((await hit(withRedirect(until), "/admin/moderation")).status, until).toBe(404);
    }
    const res = await redirectApp(withRedirect("2027-01-09")).request(`https://${WWW}/admin/moderation`, {
      redirect: "manual",
      headers: { host: WWW, "x-forwarded-host": "evil.example", origin: "https://evil.example" },
    });
    expect(res.headers.get("location")).toBe(`https://${ADMIN}/moderation`);
  });

  it("uses ADMIN_CONSOLE_URL as the target when it is set", async () => {
    const res = await hit({ ...withRedirect("2027-01-09"), ADMIN_CONSOLE_URL: "https://console.example.org" }, "/admin/moderation");
    expect(res.headers.get("location")).toBe("https://console.example.org/moderation");
  });
});

describe("adminHostGate — gate off (ADMIN_CONSOLE_HOST unset)", () => {
  it("changes nothing: the admin paths are served on every host, with the public headers", async () => {
    for (const host of [WWW, ADMIN]) {
      for (const path of ["/admin/moderation", "/api/admin/reports", "/privacy"]) {
        const res = await get({}, host, path);
        expect(res.status, `${host}${path}`).toBe(200);
        expect(res.headers.get("x-robots-tag")).toBeNull();
      }
    }
    const root = await get({}, ADMIN, "/", { redirect: "manual" });
    expect(root.status).toBe(200);
  });
});

describe("adminConsoleSecurityHeaders", () => {
  it("is a middleware factory", () => {
    expect(typeof adminConsoleSecurityHeaders({})).toBe("function");
  });
});

// Admin-console night run, problem 1 ("signed in as a business I can't reach pawpi.info"). The cause was the client-side
// redirect of "/" (src/app/page.jsx, see page.test.jsx), not this gate: with the gate on or off, the public site's pages
// pass through untouched on www whatever cookie the visitor carries.
describe("adminHostGate — the public site for a signed-in visitor on www", () => {
  const SESSION = { cookie: "__Secure-authjs.session-token=placeholder" };
  for (const [label, env] of [["gate off", {}], ["gate on", ENV]]) {
    it(`${label}: /, /provider and the public pages are served, never redirected`, async () => {
      for (const path of ["/", "/?lang=en", "/provider", "/privacy", "/support", "/account/signin"]) {
        const res = await get(env, WWW, path, { headers: SESSION });
        expect(res.status, path).toBe(200);
        expect(res.headers.get("location"), path).toBeNull();
      }
    });
  }
});
