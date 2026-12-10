// @vitest-environment node
// The admin console's second factor (adminTotp.js + adminConsoleAuth.js, migration 0189).
import { describe, it, expect, vi } from "vitest";
import { Hono } from "hono";
import { contextStorage } from "hono/context-storage";
import { adminHostGate } from "./adminHost.js";
import { hostAwareSecurityHeaders } from "./securityHeaders.js";
import { adminConsoleAuth } from "./adminConsoleAuth.js";
import { decryptSecret, totpCode } from "./adminTotp.js";

const ADMIN = "admin-console.pawpi.info";
const WWW = "www.pawpi.info";
const KEY_HEX = "ab".repeat(32);
const KEY = Buffer.from(KEY_HEX, "hex");
const GATE_ON_2FA = { ADMIN_CONSOLE_HOST: ADMIN, AUTH_SECRET: "unit-test-secret", ADMIN_TOTP_KEY: KEY_HEX };
const GATE_OFF_2FA = { AUTH_SECRET: "unit-test-secret", ADMIN_TOTP_KEY: KEY_HEX };
const CONSOLE = "Moderation queue";
const NOW = 1_800_000_000_000;
const STEP = Math.floor(NOW / 30_000);

// Tokens are readable JSON in tests (the real ones are encrypted Auth.js JWTs); the salt must match, like the real one.
const encode = async ({ token, salt }) => Buffer.from(JSON.stringify({ ...token, _salt: salt })).toString("base64url");
const decode = async ({ token, salt }) => {
  const claims = JSON.parse(Buffer.from(token, "base64url").toString());
  if (claims._salt !== salt) throw new Error("wrong salt");
  return claims;
};
const getToken = async ({ req }) => {
  const m = /(?:^|;\s*)(?:__Secure-)?authjs\.session-token=([^;]+)/.exec(req.headers.get("cookie") ?? "");
  if (!m) return null;
  try {
    return await decode({ token: m[1], salt: "__Secure-authjs.session-token" });
  } catch {
    return null;
  }
};
const lookupAdmin = async (sub) => ({ authUserId: sub, profileId: Number(sub) + 100, isAdmin: sub === "1" });

function memoryStore({ ready = true } = {}) {
  const rows = new Map();
  return {
    rows,
    ready: vi.fn(async () => ready),
    load: async (pid) => (rows.has(pid) ? { ...rows.get(pid) } : null),
    startEnrolment: async (pid, secretEnc) => {
      if (rows.get(pid)?.confirmed) return;
      rows.set(pid, { secretEnc, confirmed: false, lastUsedStep: null, recoveryHashes: [] });
    },
    confirm: async (pid, step, recoveryHashes) => {
      const row = rows.get(pid);
      if (!row || row.confirmed) return false;
      Object.assign(row, { confirmed: true, lastUsedStep: step, recoveryHashes });
      return true;
    },
    useStep: async (pid, step) => {
      const row = rows.get(pid);
      if (!row?.confirmed || (row.lastUsedStep != null && row.lastUsedStep >= step)) return false;
      row.lastUsedStep = step;
      return true;
    },
    useRecoveryCode: async (pid, hash) => {
      const row = rows.get(pid);
      if (!row?.confirmed || !row.recoveryHashes.includes(hash)) return false;
      row.recoveryHashes = row.recoveryHashes.filter((h) => h !== hash);
      return true;
    },
  };
}

function makeApp(env, { store = memoryStore(), now = () => NOW } = {}) {
  const events = [];
  const app = new Hono();
  app.use(contextStorage());
  app.use("*", hostAwareSecurityHeaders({ env }));
  app.use("*", adminHostGate({ env }));
  app.use(
    "*",
    adminConsoleAuth({
      env,
      verifyCredentials: async (email, password) =>
        password === "right-password" ? { id: email.startsWith("admin") ? 1 : 2, name: "A", email } : null,
      onEvent: (e) => events.push(e),
      getToken,
      encode,
      decode,
      isTokenRevoked: async () => false,
      lookupAdmin,
      rateLimit: async () => true,
      totpStore: store,
      now,
      renderQr: async () => '<svg data-test="qr"></svg>',
    }),
  );
  app.all("*", (c) => (c.req.path.startsWith("/api/") ? c.json({ ok: true }) : c.html(`<p>${CONSOLE}</p>`)));
  return { app, events, store };
}

const send = (app, host, path, { method = "GET", cookie, headers = {}, body } = {}) =>
  app.request(`https://${host}${path}`, {
    method,
    redirect: "manual",
    headers: { host, "x-forwarded-proto": "https", ...(cookie ? { cookie } : {}), ...headers },
    body,
  });

// A tiny browser: keeps cookies between requests.
function browser(app, host) {
  const jar = new Map();
  const keep = (res) => {
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(";");
      const name = pair.slice(0, pair.indexOf("="));
      if (attrs.some((a) => /max-age=0/i.test(a.trim()))) jar.delete(name);
      else jar.set(name, pair);
    }
    return res;
  };
  const cookie = () => [...jar.values()].join("; ");
  let lastHtml = "";
  const b = {
    jar,
    get html() {
      return lastHtml;
    },
    async get(path) {
      const res = keep(await send(app, host, path, { cookie: cookie() }));
      lastHtml = await res.clone().text();
      return res;
    },
    async post(fields) {
      const csrf = /name="csrf" value="([0-9a-f]+)"/.exec(lastHtml)?.[1];
      const cb = /name="callbackUrl" value="([^"]*)"/.exec(lastHtml)?.[1] ?? "/moderation";
      const step = /name="step" value="([a-z]+)"/.exec(lastHtml)?.[1];
      const form = new URLSearchParams({ csrf, callbackUrl: cb, lang: "en", ...(step ? { step } : {}), ...fields });
      const res = keep(
        await send(app, host, "/signin", {
          method: "POST",
          cookie: cookie(),
          headers: { "content-type": "application/x-www-form-urlencoded", origin: `https://${host}`, "sec-fetch-site": "same-origin" },
          body: form.toString(),
        }),
      );
      lastHtml = await res.clone().text();
      return res;
    },
    session() {
      const raw = jar.get("__Secure-authjs.session-token");
      return raw ? JSON.parse(Buffer.from(raw.split("=")[1], "base64url").toString()) : null;
    },
  };
  return b;
}

async function enrol(app, store) {
  const b = browser(app, ADMIN);
  await b.get("/signin?lang=en&callbackUrl=%2Fmoderation");
  await b.post({ email: "admin@example.com", password: "right-password" });
  const secret = decryptSecret(store.rows.get(101).secretEnc, KEY);
  const res = await b.post({ code: totpCode(secret, STEP) });
  const codes = [...b.html.matchAll(/<li>([a-z2-9]{5}-[a-z2-9]{5})<\/li>/g)].map((m) => m[1]);
  return { b, res, secret, codes };
}

describe("off unless ADMIN_TOTP_KEY is valid and 0189 is applied", () => {
  it("no key: password alone signs in, exactly as before, and the store is never touched", async () => {
    const store = memoryStore();
    const { app } = makeApp({ ADMIN_CONSOLE_HOST: ADMIN, AUTH_SECRET: "unit-test-secret" }, { store });
    const b = browser(app, ADMIN);
    await b.get("/signin?lang=en");
    const res = await b.post({ email: "admin@example.com", password: "right-password" });
    expect(res.status).toBe(303);
    expect(b.session().mfa).toBeUndefined();
    expect(store.ready).not.toHaveBeenCalled();
  });

  it("key set but table missing: still password only (no lockout before the migration)", async () => {
    const { app } = makeApp(GATE_ON_2FA, { store: memoryStore({ ready: false }) });
    const b = browser(app, ADMIN);
    await b.get("/signin?lang=en");
    expect((await b.post({ email: "admin@example.com", password: "right-password" })).status).toBe(303);
    expect((await b.get("/moderation")).status).toBe(200);
  });

  it("a malformed key counts as unset", async () => {
    const { app } = makeApp({ ...GATE_ON_2FA, ADMIN_TOTP_KEY: "too-short" });
    const b = browser(app, ADMIN);
    await b.get("/signin?lang=en");
    expect((await b.post({ email: "admin@example.com", password: "right-password" })).status).toBe(303);
  });
});

describe("enrolment (first sign-in after the switch)", () => {
  it("a right password shows the QR + key and sets NO session yet", async () => {
    const { app, store } = makeApp(GATE_ON_2FA);
    const b = browser(app, ADMIN);
    await b.get("/signin?lang=en");
    const res = await b.post({ email: "admin@example.com", password: "right-password" });
    expect(res.status).toBe(200);
    expect(b.html).toContain("Set up your second step");
    expect(b.html).toContain('data-test="qr"');
    expect(b.session()).toBeNull();
    expect(b.jar.has("__Host-pawpi-admin-2fa")).toBe(true);
    const row = store.rows.get(101);
    expect(row.confirmed).toBe(false);
    const secret = decryptSecret(row.secretEnc, KEY);
    expect(b.html).toContain(secret.slice(0, 4));
    expect(row.secretEnc).not.toContain(secret);
    expect((await b.get("/moderation")).status).toBe(302);
  });

  it("a wrong first code keeps the same secret and asks again", async () => {
    const { app, store } = makeApp(GATE_ON_2FA);
    const b = browser(app, ADMIN);
    await b.get("/signin?lang=en");
    await b.post({ email: "admin@example.com", password: "right-password" });
    const before = store.rows.get(101).secretEnc;
    const res = await b.post({ code: "000000" });
    expect(res.status).toBe(401);
    expect(b.html).toContain("That code didn&#39;t work");
    expect(store.rows.get(101).secretEnc).toBe(before);
    expect(b.session()).toBeNull();
  });

  it("the first right code switches it on, signs in with mfa, and shows 10 recovery codes once", async () => {
    const { app, store, events } = makeApp(GATE_ON_2FA);
    const { b, res, codes } = await enrol(app, store);
    expect(res.status).toBe(200);
    expect(b.html).toContain("Save your recovery codes");
    expect(codes).toHaveLength(10);
    expect(b.session()).toMatchObject({ sub: "1", mfa: "totp" });
    expect(store.rows.get(101)).toMatchObject({ confirmed: true, lastUsedStep: STEP });
    expect(store.rows.get(101).recoveryHashes).toHaveLength(10);
    for (const code of codes) expect(store.rows.get(101).recoveryHashes.join()).not.toContain(code);
    expect(b.jar.has("__Host-pawpi-admin-2fa")).toBe(false);
    expect((await b.get("/moderation")).status).toBe(200);
    expect(events.filter((e) => e.type === "signin_success")).toHaveLength(1);
  });

  it("a password sign-in alone never resets an enrolled secret", async () => {
    const { app, store } = makeApp(GATE_ON_2FA);
    await enrol(app, store);
    const enc = store.rows.get(101).secretEnc;
    const b = browser(app, ADMIN);
    await b.get("/signin?lang=en");
    await b.post({ email: "admin@example.com", password: "right-password" });
    expect(b.html).toContain("Enter your code");
    expect(b.html).not.toContain('data-test="qr"');
    expect(store.rows.get(101).secretEnc).toBe(enc);
  });
});

describe("signing in when enrolled", () => {
  async function enrolled() {
    const made = makeApp(GATE_ON_2FA);
    const { secret, codes } = await enrol(made.app, made.store);
    return { ...made, secret, codes };
  }

  it("password, then the current code: signed in with mfa", async () => {
    const { app, secret } = await enrolled();
    const b = browser(app, ADMIN);
    await b.get("/signin?lang=en");
    await b.post({ email: "admin@example.com", password: "right-password" });
    expect(b.session()).toBeNull();
    const res = await b.post({ code: totpCode(secret, STEP + 1) });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/moderation");
    expect(b.session()).toMatchObject({ mfa: "totp" });
  });

  it("the same code cannot be used twice (replay)", async () => {
    const { app, secret } = await enrolled();
    const code = totpCode(secret, STEP); // already used by the enrolment
    const b = browser(app, ADMIN);
    await b.get("/signin?lang=en");
    await b.post({ email: "admin@example.com", password: "right-password" });
    expect((await b.post({ code })).status).toBe(401);
    expect(b.session()).toBeNull();
  });

  it("a wrong code fails, is reported, and leaves no session", async () => {
    const { app, events } = await enrolled();
    const b = browser(app, ADMIN);
    await b.get("/signin?lang=en");
    await b.post({ email: "admin@example.com", password: "right-password" });
    const res = await b.post({ code: "123456" });
    expect(res.status).toBe(401);
    expect(b.session()).toBeNull();
    expect(events.at(-1)).toEqual({ type: "signin_failure" });
  });

  it("a recovery code works once", async () => {
    const { app, codes } = await enrolled();
    for (const expected of [303, 401]) {
      const b = browser(app, ADMIN);
      await b.get("/signin?lang=en");
      await b.post({ email: "admin@example.com", password: "right-password" });
      expect((await b.post({ code: codes[0].toUpperCase() })).status).toBe(expected);
    }
  });

  it("the code step without the password step first is refused", async () => {
    const { app, secret } = await enrolled();
    const b = browser(app, ADMIN);
    await b.get("/signin?lang=en");
    const form = b.html.replace('name="lang" value="en">', 'name="lang" value="en">\n<input type="hidden" name="step" value="code">');
    Object.defineProperty(b, "html", { get: () => form });
    const res = await b.post({ code: totpCode(secret, STEP + 1) });
    expect(res.status).toBe(401);
    expect(b.session()).toBeNull();
  });

  it("an expired pending step asks for the password again", async () => {
    let t = NOW;
    const store = memoryStore();
    const made = makeApp(GATE_ON_2FA, { store, now: () => t });
    const { secret } = await enrol(made.app, store);
    const b = browser(made.app, ADMIN);
    await b.get("/signin?lang=en");
    await b.post({ email: "admin@example.com", password: "right-password" });
    t = NOW + 11 * 60 * 1000;
    // The fake encode has no exp; mimic the real JWT's exp check through the claim the real encode adds.
    const raw = b.jar.get("__Host-pawpi-admin-2fa");
    const claims = JSON.parse(Buffer.from(raw.split("=")[1], "base64url").toString());
    b.jar.set("__Host-pawpi-admin-2fa", `__Host-pawpi-admin-2fa=${Buffer.from(JSON.stringify({ ...claims, exp: Math.floor(NOW / 1000) + 600 })).toString("base64url")}`);
    const res = await b.post({ code: totpCode(secret, Math.floor(t / 30_000)) });
    expect(res.status).toBe(401);
    expect(b.html).toContain("took too long");
  });
});

describe("a session that skipped the second factor gets nothing", () => {
  const noMfaSession = async () => `__Secure-authjs.session-token=${await encode({ token: { sub: "1" }, salt: "__Secure-authjs.session-token" })}`;
  const mfaSession = async () =>
    `__Secure-authjs.session-token=${await encode({ token: { sub: "1", mfa: "totp" }, salt: "__Secure-authjs.session-token" })}`;

  it("console pages redirect to the sign-in, data and files are refused", async () => {
    const { app } = makeApp(GATE_ON_2FA);
    const cookie = await noMfaSession();
    expect((await send(app, ADMIN, "/moderation", { cookie })).status).toBe(302);
    expect((await send(app, ADMIN, "/moderation.data", { cookie })).status).toBe(401);
    expect((await send(app, ADMIN, "/assets/x.js", { cookie })).status).toBe(404);
    expect((await send(app, ADMIN, "/moderation", { cookie: await mfaSession() })).status).toBe(200);
  });

  it("the admin API answers 401 to it, on the admin host and (gate off) on www", async () => {
    for (const [env, host] of [[GATE_ON_2FA, ADMIN], [GATE_OFF_2FA, WWW]]) {
      const { app } = makeApp(env);
      const res = await send(app, host, "/api/admin/reports", { cookie: await noMfaSession() });
      expect(res.status, host).toBe(401);
      expect((await send(app, host, "/api/admin/reports", { cookie: await mfaSession() })).status, host).toBe(200);
    }
  });

  it("non-admins and signed-out callers of the admin API are left to the route (unchanged answers)", async () => {
    const { app } = makeApp(GATE_OFF_2FA);
    const business = `__Secure-authjs.session-token=${await encode({ token: { sub: "2" }, salt: "__Secure-authjs.session-token" })}`;
    expect((await send(app, WWW, "/api/admin/me", { cookie: business })).status).toBe(200);
    expect((await send(app, WWW, "/api/admin/me")).status).toBe(200);
  });

  it("GET /signin with such a session shows the form instead of bouncing back to the console", async () => {
    const { app } = makeApp(GATE_ON_2FA);
    const res = await send(app, ADMIN, "/signin?lang=en", { cookie: await noMfaSession() });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('name="password"');
  });
});
