// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";
import { apiNotFound } from "./apiNotFound.js";
import { isPageWriteRequest, rejectPageWrites, PAGE_METHOD_NOT_ALLOWED_BODY } from "./pageMethods.js";

// Mirrors __create/index.ts: the guard, then the API, then a stand-in for React Router (which would answer a POST to a
// page with 405 and log 'You made a POST request to "/" but did not provide an action for route "root"').
function buildApp(reached) {
  const api = new Hono();
  api.post("/pets", (c) => c.json({ created: true }, 201));
  const app = new Hono();
  app.use("*", rejectPageWrites());
  app.route("/api", api);
  app.all("/api/*", apiNotFound);
  app.all("*", (c) => {
    reached.push(`${c.req.method} ${c.req.path}`);
    return c.html("<html>page</html>");
  });
  return app;
}

describe("isPageWriteRequest", () => {
  it.each(["POST", "PUT", "PATCH", "DELETE", "post"])("%s to a page is refused", (method) => {
    expect(isPageWriteRequest(method, "/")).toBe(true);
    expect(isPageWriteRequest(method, "/privacy")).toBe(true);
  });

  it.each(["GET", "HEAD", "OPTIONS"])("%s to a page passes", (method) => {
    expect(isPageWriteRequest(method, "/")).toBe(false);
  });

  it("never touches /api", () => {
    for (const p of ["/api", "/api/", "/api/pets", "/api/auth/callback/apple"]) {
      expect(isPageWriteRequest("POST", p)).toBe(false);
    }
  });
});

describe("rejectPageWrites (Hono)", () => {
  it("a bot POST to / gets a quiet 405 and never reaches React Router", async () => {
    const reached = [];
    const res = await buildApp(reached).request("http://x/", { method: "POST", body: "a=1" });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD");
    expect(await res.text()).toBe(PAGE_METHOD_NOT_ALLOWED_BODY);
    expect(reached).toEqual([]);
  });

  it("pages still load and API writes still work", async () => {
    const reached = [];
    const app = buildApp(reached);
    expect((await app.request("http://x/")).status).toBe(200);
    expect((await app.request("http://x/api/pets", { method: "POST" })).status).toBe(201);
    expect((await app.request("http://x/api/nope", { method: "POST" })).status).toBe(404);
    expect(reached).toEqual(["GET /"]);
  });
});

describe("__create/index.ts wiring", () => {
  const entry = readFileSync(resolve(__dirname, "../../../../__create/index.ts"), "utf8");
  const at = (needle) => {
    const i = entry.indexOf(needle);
    expect(i, needle).toBeGreaterThan(-1);
    return i;
  };

  it("runs after the middlewares that answer a non-GET page path themselves, before the routes and React Router", () => {
    const guard = at("app.use('*', rejectPageWrites())");
    for (const earlier of ["app.use('*', adminConsoleAuth(", "app.use('*', agentDirectory())"]) {
      expect(guard, earlier).toBeGreaterThan(at(earlier));
    }
    for (const later of ["app.route(API_BASENAME, api)", "createHonoServer("]) {
      expect(at(later), later).toBeGreaterThan(guard);
    }
  });
});
