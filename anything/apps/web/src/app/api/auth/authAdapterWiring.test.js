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

// Regression guard: a non-client-safe AuthError (Configuration, and anything @auth/core doesn't
// recognize as client-safe) redirects to its OWN built-in error page when no `pages.error` is
// configured, and that built-in page answers HTTP 500 by design (@auth/core lib/pages/error.js).
// That redirect throws nothing, so authErrorGuard never sees it -- this is why /api/auth/error
// kept showing up as 500s in production (issues #1380/#1381) even with the guard wired in.
// Pointing pages.error at our own sign-in page (which already reads ?error=) stops the 500s.
describe("auth error page config", () => {
  it("configures pages.error so AuthError redirects never hit @auth/core's built-in 500 page", () => {
    const src = readFileSync(resolve(__dirname, "../../../../__create/index.ts"), "utf8");
    const cfg = src.slice(src.indexOf("initAuthConfig("), src.indexOf("providers: ["));
    expect(cfg).toMatch(/error:\s*'\/account\/signin',/);
  });
});
