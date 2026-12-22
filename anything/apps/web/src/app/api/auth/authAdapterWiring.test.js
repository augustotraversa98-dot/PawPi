import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Regression guard: Google OAuth silently ran WITHOUT a DB adapter (no auth_users rows, session
// sub = random UUID → every API call 22P02/500). The adapter must stay on initAuthConfig.
describe("auth handler config", () => {
  it("passes the database adapter to initAuthConfig", () => {
    const src = readFileSync(resolve(__dirname, "../../../../__create/index.ts"), "utf8");
    const cfg = src.slice(src.indexOf("initAuthConfig("), src.indexOf("providers: ["));
    expect(cfg).toMatch(/^\s*adapter,\s*$/m);
  });
});

// Ghost-session guard: the /api/* middleware must 401 a non-integer sub BEFORE the iat gate
// (a token without iat used to skip the check and 500 downstream). The guard lives in
// api/utils/sessionGuard.js (behaviour covered by sessionGuard.test.js); this keeps the ordering
// invariant in the source and checks the server entry file still mounts it on /api/*.
describe("api ghost-session guard", () => {
  it("is mounted on /api/* in the server entry file", () => {
    const src = readFileSync(resolve(__dirname, "../../../../__create/index.ts"), "utf8");
    expect(src).toMatch(/app\.use\('\/api\/\*', sessionGuard\(\)\);/);
  });

  it("rejects non-integer subs independent of iat, ahead of the revocation lookup", () => {
    const g = readFileSync(resolve(__dirname, "../utils/sessionGuard.js"), "utf8");
    expect(g.indexOf("isValidAuthUserId(sub)")).toBeGreaterThan(-1);
    expect(g.indexOf("isValidAuthUserId(sub)")).toBeLessThan(g.indexOf("await isTokenRevoked(sub, iat)"));
    expect(g).not.toMatch(/sub != null && typeof iat === 'number'/);
  });
});

// Regression guard: a thrown AuthError (UnknownAction, InvalidProvider, InvalidCheck — a stale
// callback, an unsupported action, a scanner probing a disabled provider) used to fall through to
// the generic onError and answer 500, making /api/auth/* the top 5xx route in production health
// digests (see authErrorGuard.js). authErrorGuard.test.js covers the guard function in isolation;
// this keeps it wired around the real handler mounted on /api/auth/*.
describe("auth error guard wiring", () => {
  it("wraps authHandler() with authErrorGuard() on the /api/auth/* mount", () => {
    const src = readFileSync(resolve(__dirname, "../../../../__create/index.ts"), "utf8");
    const mount = src.slice(src.indexOf("app.use('/api/auth/*'"), src.indexOf("stampSessionExpired()"));
    expect(mount).toMatch(/return authErrorGuard\(authHandler\(\)\)\(c, next\);/);
  });
});

// Regression guard: with no `pages.error`, @auth/core answers GET /api/auth/error (its own
// action, see is-auth-action.ts) with its built-in error page, which 500s off-platform — this
// was the only route in production 5xx digests (health sweep, 2026-12-22), driven by scanners
// and stale callbacks hitting /api/auth/* and getting redirected to the error action. Point it
// at the existing sign-in page instead, which already reads ?error= (account/signin/page.jsx).
describe("auth error page wiring", () => {
  it("points pages.error at the sign-in page", () => {
    const src = readFileSync(resolve(__dirname, "../../../../__create/index.ts"), "utf8");
    const start = src.indexOf("pages: {");
    const cfg = src.slice(start, src.indexOf("},", start) + 2);
    expect(cfg).toMatch(/error:\s*'\/account\/signin'/);
  });
});
