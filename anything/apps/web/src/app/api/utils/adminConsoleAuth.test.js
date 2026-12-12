// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { Hono } from "hono";
import { contextStorage } from "hono/context-storage";
import { adminHostGate } from "./adminHost.js";
import { hostAwareSecurityHeaders } from "./securityHeaders.js";
import {
  ADMIN_SESSION_MAX_AGE_SECONDS,
  ADMIN_SIGNIN_COPY,
  accountSubject,
  adminConsoleAuth,
  consoleResourceKind,
  pickAdminLang,
  safeAdminCallbackPath,
} from "./adminConsoleAuth.js";

const ADMIN = "admin-console.pawpi.info";
const WWW = "www.pawpi.info";
const GATE_ON = { ADMIN_CONSOLE_HOST: ADMIN, AUTH_SECRET: "unit-test-secret" };
const GATE_OFF = { AUTH_SECRET: "unit-test-secret" };

// What the console is made of. If the server ever hands any of it to a visitor without an admin session, the console
// "previews" (problem 2). The fallback route below plays the console: it answers with all of these strings.
const CONSOLE_STRINGS = [
  "Moderation queue",
  "Cola de moderación",
  "Open",
  "Abiertos",
  "Actioned",
  "Accionados",
  "Dismissed",
  "Descartados",
  "Business requests",
  "Solicitudes de negocios",
  "Reported author",
  "Remove content",
  "Ban the author",
  "Audit log",
  "Registro de auditoría",
];
const CONSOLE_BODY = `<html><body>${CONSOLE_STRINGS.join(" | ")}</body></html>`;

// The business / app sign-in's wording, which must never appear on the admin sign-in (problem 3).
const BUSINESS_SIGNIN_STRINGS = [
  "Create account",
  "Crear cuenta",
  "Google",
  "Apple",
  "Get the PawPi app",
  "PawPi",
  "For businesses",
  "Para negocios",
  "App Store",
  "signup",
];

// Sessions are a plain "sub" in a fake cookie; the token reader and the admin lookup are injected.
const SESSIONS = { admin: "1", owner: "2" };
const fakeGetToken = async ({ req }) => {
  const m = /(?:^|;\s*)(?:__Secure-)?authjs\.session-token=([^;]+)/.exec(req.headers.get("cookie") ?? "");
  if (!m) return null;
  return { sub: m[1], iat: 1 };
};
const fakeLookupAdmin = async (sub) => ({ authUserId: sub, profileId: Number(sub) + 100, isAdmin: sub === SESSIONS.admin });

function makeApp(env, overrides = {}) {
  const events = [];
  const verifyCredentials = vi.fn(async (email, password) => {
    if (email === "admin@example.com" && password === "right-password") return { id: 1, name: "A", email };
    if (email === "owner@example.com" && password === "right-password") return { id: 2, name: "O", email };
    return null;
  });
  const app = new Hono();
  app.use(contextStorage());
  app.use("*", hostAwareSecurityHeaders({ env }));
  app.use("*", adminHostGate({ env }));
  app.use(
    "*",
    adminConsoleAuth({
      env,
      verifyCredentials,
      onEvent: (e) => events.push(e),
      getToken: fakeGetToken,
      encode: async ({ token, salt, maxAge }) => `jwt(${token.sub},${salt},${maxAge})`,
      isTokenRevoked: async () => false,
      lookupAdmin: fakeLookupAdmin,
      rateLimit: async () => true,
      ...overrides,
    }),
  );
  app.all("*", (c) => c.html(CONSOLE_BODY));
  return { app, events, verifyCredentials };
}

const send = (app, host, path, { method = "GET", cookie, headers = {}, body } = {}) =>
  app.request(`https://${host}${path}`, {
    method,
    redirect: "manual",
    headers: { host, "x-forwarded-proto": "https", ...(cookie ? { cookie } : {}), ...headers },
    body,
  });

const sessionCookie = (sub) => `__Secure-authjs.session-token=${sub}`;

// Opens /signin, then posts the form with its CSRF token (as a browser would).
async function signIn(app, host, { email, password, callbackUrl = "/moderation", lang = "en", extraCookie = "", headers } = {}) {
  const page = await send(app, host, `/signin?lang=${lang}&callbackUrl=${encodeURIComponent(callbackUrl)}`);
  const html = await page.text();
  const csrf = /name="csrf" value="([0-9a-f]+)"/.exec(html)?.[1];
  const csrfCookie = page.headers.getSetCookie().find((c) => c.startsWith("__Host-pawpi-admin-signin="))?.split(";")[0];
  const cb = /name="callbackUrl" value="([^"]*)"/.exec(html)?.[1];
  const form = new URLSearchParams({ csrf, callbackUrl: cb, lang, email, password });
  return send(app, host, "/signin", {
    method: "POST",
    cookie: [csrfCookie, extraCookie].filter(Boolean).join("; "),
    headers: headers ?? { "content-type": "application/x-www-form-urlencoded", origin: `https://${host}`, "sec-fetch-site": "same-origin" },
    body: form.toString(),
  });
}

const CONSOLE_ROUTES = [
  "/moderation",
  "/business-requests",
  "/moderation.data",
  "/business-requests.data",
  "/audit-log",
  "/audit-log.data",
  "/overview",
  "/product",
  "/users",
  "/businesses",
  "/Moderation/",
  "/moderation?status=open",
  "/",
  "/__manifest?p=%2Fmoderation",
  "/assets/moderation-abc123.js",
  "/assets/entry.client-def456.js",
  "/fonts/nunito.woff2",
  "/images/x.png",
];

describe("problem 2 — signed out, the admin host shows nothing of the console", () => {
  it.each(CONSOLE_ROUTES)("%s: no console strings in the response", async (path) => {
    const { app } = makeApp(GATE_ON);
    const res = await send(app, ADMIN, path);
    const body = await res.text();
    for (const s of CONSOLE_STRINGS) expect(body, `${path} leaked "${s}"`).not.toContain(s);
    expect(res.status).not.toBe(200);
  });

  it("a console page redirects to the admin sign-in, keeping only the page as the way back", async () => {
    const { app } = makeApp(GATE_ON);
    for (const [path, back] of [
      ["/moderation", "/moderation"],
      ["/business-requests", "/business-requests"],
      ["/moderation?evil=https://x.example", "/moderation"],
    ]) {
      const res = await send(app, ADMIN, path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get("location"), path).toBe(`/signin?callbackUrl=${encodeURIComponent(back)}`);
    }
  });

  it("following the redirect lands on the sign-in page, which has none of the console either", async () => {
    const { app } = makeApp(GATE_ON);
    const res = await send(app, ADMIN, "/signin?callbackUrl=%2Fmoderation");
    expect(res.status).toBe(200);
    const body = await res.text();
    for (const s of CONSOLE_STRINGS) expect(body).not.toContain(s);
  });

  it("a signed-in non-admin gets 'No access' with no console, and is signed out of the admin host", async () => {
    const { app } = makeApp(GATE_ON);
    for (const path of CONSOLE_ROUTES.filter((p) => p !== "/")) {
      const res = await send(app, ADMIN, path, { cookie: sessionCookie(SESSIONS.owner) });
      const body = await res.text();
      for (const s of CONSOLE_STRINGS) expect(body, `${path} leaked "${s}"`).not.toContain(s);
      expect(res.status, path).not.toBe(200);
    }
    const page = await send(app, ADMIN, "/moderation?lang=en", { cookie: sessionCookie(SESSIONS.owner) });
    expect(page.status).toBe(403);
    expect(await page.text()).toContain("No access");
    expect(page.headers.getSetCookie().some((c) => /^__Secure-authjs\.session-token=;.*Max-Age=0/.test(c))).toBe(true);
  });

  it("an admin session gets the console, its data and its files", async () => {
    const { app } = makeApp(GATE_ON);
    for (const path of ["/moderation", "/business-requests", "/moderation.data", "/__manifest", "/assets/moderation-abc.js"]) {
      const res = await send(app, ADMIN, path, { cookie: sessionCookie(SESSIONS.admin) });
      expect(res.status, path).toBe(200);
      expect(await res.text()).toContain("Moderation queue");
    }
  });

  it("a database failure during the admin check fails closed (503, nothing of the console)", async () => {
    const { app } = makeApp(GATE_ON, { lookupAdmin: async () => { throw new Error("db down"); } });
    const res = await send(app, ADMIN, "/moderation", { cookie: sessionCookie(SESSIONS.admin) });
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("Moderation queue");
  });

  it("a revoked or ghost session counts as signed out", async () => {
    const { app } = makeApp(GATE_ON, { isTokenRevoked: async () => true });
    expect((await send(app, ADMIN, "/moderation", { cookie: sessionCookie(SESSIONS.admin) })).status).toBe(302);
    const ghost = makeApp(GATE_ON).app;
    expect((await send(ghost, ADMIN, "/moderation", { cookie: sessionCookie("not-a-number") })).status).toBe(302);
  });

  it("the favicon and robots.txt stay public", async () => {
    const { app } = makeApp(GATE_ON);
    expect((await send(app, ADMIN, "/favicon.png")).status).toBe(200);
    expect(await (await send(app, ADMIN, "/robots.txt")).text()).toBe("User-agent: *\nDisallow: /\n");
  });
});

describe("problem 3 — the admin host's own sign-in page", () => {
  for (const lang of ["en", "es"]) {
    it(`${lang}: email + password only, generic wording, no business / app / social copy`, async () => {
      const { app } = makeApp(GATE_ON);
      const res = await send(app, ADMIN, `/signin?lang=${lang}`);
      const html = await res.text();
      const t = ADMIN_SIGNIN_COPY[lang];
      expect(html).toContain(`<h1>${t.title}</h1>`);
      expect(html).toContain('type="email" name="email"');
      expect(html).toContain('type="password" name="password"');
      expect(html).toContain('action="/signin"');
      expect(html.match(/<input/g)).toHaveLength(5); // csrf, callbackUrl, lang, email, password
      expect(html.match(/<a /g)).toHaveLength(1); // only the language switch
      expect(html).not.toMatch(/<script/i);
      for (const s of BUSINESS_SIGNIN_STRINGS) expect(html, s).not.toContain(s);
    });
  }

  it("defaults to Spanish, English when the browser prefers it", () => {
    const req = (al) => new Request("https://x/", { headers: al ? { "accept-language": al } : {} });
    expect(pickAdminLang(req())).toBe("es");
    expect(pickAdminLang(req("en-US,en;q=0.9,es;q=0.5"))).toBe("en");
    expect(pickAdminLang(req("es-AR,en;q=0.5"))).toBe("es");
    expect(pickAdminLang(req("en-US"), "es")).toBe("es");
  });

  it("is noindex (header + meta), never cached, under the strict admin CSP", async () => {
    const { app } = makeApp(GATE_ON);
    const res = await send(app, ADMIN, "/signin");
    expect(res.headers.get("x-robots-tag")).toContain("noindex");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toContain('<meta name="robots" content="noindex');
    const csp = res.headers.get("content-security-policy");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).not.toMatch(/script-src[^;]*https:/);
  });

  it("an admin signs in and lands on the console, with a host-only, Lax, Secure, HttpOnly session of at most 12 hours", async () => {
    const { app, events } = makeApp(GATE_ON);
    const res = await signIn(app, ADMIN, { email: "admin@example.com", password: "right-password", callbackUrl: "/business-requests" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/business-requests");
    const session = res.headers.getSetCookie().find((c) => c.startsWith("__Secure-authjs.session-token="));
    expect(session).toContain(`jwt(1,__Secure-authjs.session-token,${ADMIN_SESSION_MAX_AGE_SECONDS})`);
    expect(session).toMatch(/; HttpOnly/);
    expect(session).toMatch(/; SameSite=Lax/);
    expect(session).toMatch(/; Secure/);
    expect(session).not.toMatch(/domain=/i);
    expect(session).toContain(`Max-Age=${ADMIN_SESSION_MAX_AGE_SECONDS}`);
    expect(events).toEqual([{ type: "signin_success", authUserId: "1", profileId: 101 }]);
  });

  it("a non-admin account gets a generic 'No access', no session, and loses any session it had", async () => {
    const { app, events } = makeApp(GATE_ON);
    const res = await signIn(app, ADMIN, {
      email: "owner@example.com",
      password: "right-password",
      extraCookie: sessionCookie(SESSIONS.owner),
    });
    expect(res.status).toBe(403);
    const html = await res.text();
    expect(html).toContain("No access");
    for (const s of CONSOLE_STRINGS) expect(html).not.toContain(s);
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((c) => /^__Secure-authjs\.session-token=jwt/.test(c))).toBe(false);
    expect(cookies.some((c) => /^__Secure-authjs\.session-token=;.*Max-Age=0/.test(c))).toBe(true);
    expect(events).toEqual([{ type: "no_access", authUserId: "2", profileId: 102 }]);
  });

  it("a wrong password and an unknown email get the very same generic answer", async () => {
    const { app, events } = makeApp(GATE_ON);
    const wrong = await signIn(app, ADMIN, { email: "admin@example.com", password: "nope" });
    const unknown = await signIn(app, ADMIN, { email: "nobody@example.com", password: "nope" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    const strip = (html) => html.replace(/value="[0-9a-f]{64}"/, "");
    expect(strip(await wrong.text())).toBe(strip(await unknown.text()));
    expect(events.map((e) => e.type)).toEqual(["signin_failure", "signin_failure"]);
    // the event never carries the address or the password
    expect(JSON.stringify(events)).not.toMatch(/example\.com|nope/);
  });

  it("is rate limited per sender and per account (hashed), with the same generic wording", async () => {
    const rateLimit = vi.fn(async () => false);
    const { app, verifyCredentials } = makeApp(GATE_ON, { rateLimit });
    const res = await signIn(app, ADMIN, {
      email: "admin@example.com",
      password: "right-password",
      lang: "es",
    });
    expect(res.status).toBe(429);
    expect(await res.text()).toContain(ADMIN_SIGNIN_COPY.es.tooMany);
    expect(verifyCredentials).not.toHaveBeenCalled();
    const subjects = rateLimit.mock.calls[0][0];
    expect(subjects).toContain(accountSubject("admin@example.com", GATE_ON.AUTH_SECRET));
    expect(JSON.stringify(subjects)).not.toContain("example.com");
  });

  it("accepts the form a browser posts with Origin: null (the page's no-referrer policy) when Sec-Fetch-Site is same-origin", async () => {
    const { app, verifyCredentials } = makeApp(GATE_ON);
    const form = { "content-type": "application/x-www-form-urlencoded" };
    const ok = await signIn(app, ADMIN, {
      email: "admin@example.com",
      password: "right-password",
      headers: { ...form, origin: "null", "sec-fetch-site": "same-origin" },
    });
    expect(ok.status).not.toBe(403);
    expect(verifyCredentials).toHaveBeenCalledTimes(1);
    const noSite = await signIn(app, ADMIN, { email: "admin@example.com", password: "right-password", headers: { ...form, origin: "null" } });
    expect(noSite.status).toBe(403);
    const crossSite = await signIn(app, ADMIN, {
      email: "admin@example.com",
      password: "right-password",
      headers: { ...form, origin: "null", "sec-fetch-site": "cross-site" },
    });
    expect(crossSite.status).toBe(403);
    expect(verifyCredentials).toHaveBeenCalledTimes(1);
  });

  it("refuses a post without the page's CSRF token or from another origin", async () => {
    const { app, verifyCredentials } = makeApp(GATE_ON);
    const form = new URLSearchParams({ csrf: "f".repeat(64), email: "admin@example.com", password: "right-password" });
    const forged = await send(app, ADMIN, "/signin", {
      method: "POST",
      cookie: `__Host-pawpi-admin-signin=${"e".repeat(64)}`,
      headers: { "content-type": "application/x-www-form-urlencoded", origin: `https://${ADMIN}` },
      body: form.toString(),
    });
    expect(forged.status).toBe(403);
    const crossSite = await send(app, ADMIN, "/signin", {
      method: "POST",
      cookie: `__Host-pawpi-admin-signin=${"f".repeat(64)}`,
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      body: form.toString(),
    });
    expect(crossSite.status).toBe(403);
    expect(verifyCredentials).not.toHaveBeenCalled();
  });

  it.each([
    ["https://www.pawpi.info/moderation", "/moderation"],
    ["//evil.example/moderation", "/moderation"],
    ["/\\evil.example", "/moderation"],
    ["https://evil.example", "/moderation"],
    ["javascript:alert(1)", "/moderation"],
    ["/privacy", "/moderation"],
    ["/provider", "/moderation"],
    ["/api/admin/reports", "/moderation"],
    ["/business-requests", "/business-requests"],
    ["/business-requests?x=1#y", "/business-requests"],
    ["/%2e%2e/business-requests", "/business-requests"],
    ["", "/moderation"],
  ])("callbackUrl %s → %s (same host, console paths only)", (input, out) => {
    expect(safeAdminCallbackPath(input)).toBe(out);
  });

  it("the post-sign-in redirect never leaves the admin host, whatever callbackUrl the form carries", async () => {
    const { app } = makeApp(GATE_ON);
    const res = await signIn(app, ADMIN, {
      email: "admin@example.com",
      password: "right-password",
      callbackUrl: "https://www.pawpi.info/provider",
    });
    expect(res.headers.get("location")).toBe("/moderation");
  });

  it("an admin who already has a session skips the form", async () => {
    const { app } = makeApp(GATE_ON);
    const res = await send(app, ADMIN, "/signin?callbackUrl=%2Fbusiness-requests", { cookie: sessionCookie(SESSIONS.admin) });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/business-requests");
  });

  it("sign-out (POST, same origin) removes the session and goes back to the sign-in", async () => {
    const { app } = makeApp(GATE_ON);
    const res = await send(app, ADMIN, "/signout", {
      method: "POST",
      cookie: sessionCookie(SESSIONS.admin),
      headers: { origin: `https://${ADMIN}`, "sec-fetch-site": "same-origin" },
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toMatch(/^\/signin/);
    expect(res.headers.getSetCookie().some((c) => /^__Secure-authjs\.session-token=;.*Max-Age=0/.test(c))).toBe(true);
    const forged = await send(app, ADMIN, "/signout", { method: "POST", headers: { origin: "https://evil.example" } });
    expect(forged.status).toBe(403);
  });

  it.each([
    "/account/signin",
    "/account/signup",
    "/account/logout",
    "/api/auth/providers",
    "/api/auth/signin/google",
    "/api/auth/signin/apple-business-web",
    "/api/auth/callback/google",
    "/api/auth/callback/credentials-signup",
    "/api/auth/callback/credentials-signin",
  ])("%s answers 404 on the admin host (no sign-up, no social sign-in, no business sign-in)", async (path) => {
    const { app } = makeApp(GATE_ON);
    expect((await send(app, ADMIN, path)).status).toBe(404);
    expect((await send(app, ADMIN, path, { method: "POST" })).status).toBe(404);
  });
});

describe("gate OFF (today's production): the console still lives on every host", () => {
  it("console pages need an admin session on every host, and send others to /signin", async () => {
    const { app } = makeApp(GATE_OFF);
    for (const host of [WWW, ADMIN]) {
      for (const path of ["/moderation", "/business-requests"]) {
        const res = await send(app, host, path);
        expect(res.status, `${host}${path}`).toBe(302);
        expect(res.headers.get("location")).toMatch(/^\/signin\?callbackUrl=/);
        expect(await res.text()).not.toContain("Moderation queue");
      }
      expect((await send(app, host, "/moderation", { cookie: sessionCookie(SESSIONS.admin) })).status).toBe(200);
      expect((await send(app, host, "/signin")).status).toBe(200);
    }
  });

  it("never signs a business out of www, and leaves the public site and its files alone", async () => {
    const { app } = makeApp(GATE_OFF);
    const res = await send(app, WWW, "/moderation", { cookie: sessionCookie(SESSIONS.owner) });
    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie()).toEqual([]);
    for (const path of ["/", "/provider", "/assets/entry.client-abc.js", "/__manifest"]) {
      expect((await send(app, WWW, path)).status, path).toBe(200);
    }
  });
});

describe("gate ON: the public host is untouched", () => {
  it("has no /signin and the console stays a 404", async () => {
    const { app } = makeApp(GATE_ON);
    // /signin is not the guard's on www: it falls through to the site (a 404 page in the real app).
    expect(await (await send(app, WWW, "/signin")).text()).toBe(CONSOLE_BODY);
    expect((await send(app, WWW, "/moderation")).status).toBe(404);
    for (const path of ["/", "/provider", "/assets/entry.client-abc.js"]) {
      expect((await send(app, WWW, path, { cookie: sessionCookie(SESSIONS.owner) })).status, path).toBe(200);
    }
  });
});

describe("consoleResourceKind", () => {
  it("classifies pages, data requests and built files", () => {
    expect(consoleResourceKind("/moderation")).toBe("page");
    expect(consoleResourceKind("/moderation.data")).toBe("data");
    expect(consoleResourceKind("/assets/a.js")).toBe("static");
    expect(consoleResourceKind("/assets/a.js", { withStatic: false })).toBeNull();
    expect(consoleResourceKind("/admin/moderation")).toBeNull(); // the old page is gone
    expect(consoleResourceKind("/favicon.png")).toBeNull();
  });
});

describe("ADMIN_EMAIL_DOMAINS: only admin accounts on the listed email domains (owner decision 2026-12-10)", () => {
  const RULE = { ...GATE_ON, ADMIN_EMAIL_DOMAINS: "pawpi.info" };
  // Sessions carry the email they were signed in with: "1" = admin on gmail, "3" = admin on pawpi.info.
  const EMAILS = { 1: "admin@example.com", 3: "tats@pawpi.info" };
  const tokenWithEmail = async ({ req }) => {
    const m = /(?:^|;\s*)(?:__Secure-)?authjs\.session-token=([^;]+)/.exec(req.headers.get("cookie") ?? "");
    return m ? { sub: m[1], iat: 1, email: EMAILS[m[1]] ?? null } : null;
  };
  const lookup = async (sub) => ({ authUserId: sub, profileId: Number(sub) + 100, isAdmin: sub === "1" || sub === "3" });
  const credentials = vi.fn(async (email, password) => {
    if (password !== "right-password") return null;
    if (email === "admin@example.com") return { id: 1, name: "A", email };
    if (email === "tats@pawpi.info") return { id: 3, name: "T", email };
    return null;
  });
  const app = (env) => makeApp(env, { getToken: tokenWithEmail, lookupAdmin: lookup, verifyCredentials: credentials });

  it("an admin on another domain gets 'No access' at sign-in and no session", async () => {
    const { app: a, events } = app(RULE);
    const res = await signIn(a, ADMIN, { email: "admin@example.com", password: "right-password" });
    expect(await res.text()).toMatch(/No access/i);
    expect(res.headers.getSetCookie().some((c) => /authjs\.session-token=jwt/.test(c))).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: "no_access" });
  });

  it("an admin on the listed domain signs in", async () => {
    const { app: a } = app(RULE);
    const res = await signIn(a, ADMIN, { email: "tats@pawpi.info", password: "right-password" });
    expect(res.status).toBe(303);
    expect(res.headers.getSetCookie().some((c) => /authjs\.session-token=jwt\(3,/.test(c))).toBe(true);
  });

  it("an existing session on another domain sees no console and gets 403 from /api/admin/*", async () => {
    const { app: a } = app(RULE);
    const page = await send(a, ADMIN, "/overview", { cookie: sessionCookie("1") });
    const body = await page.text();
    for (const s of CONSOLE_STRINGS) expect(body).not.toContain(s);
    const api = await send(a, ADMIN, "/api/admin/overview", { cookie: sessionCookie("1") });
    expect(api.status).toBe(403);
    const ok = await send(a, ADMIN, "/api/admin/overview", { cookie: sessionCookie("3") });
    expect(ok.status).toBe(200);
  });

  it("unset = no rule: the gmail admin signs in exactly as before", async () => {
    const { app: a } = app(GATE_ON);
    const res = await signIn(a, ADMIN, { email: "admin@example.com", password: "right-password" });
    expect(res.status).toBe(303);
  });
});
