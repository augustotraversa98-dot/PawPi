import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { describe, expect, it } from "vitest";

import {
  JSON_BODY_LIMIT_BYTES,
  UPLOAD_BODY_LIMIT_BYTES,
  bodyLimitBytesFor,
  isJsonBodyRequest,
} from "./bodyLimits";

describe("isJsonBodyRequest", () => {
  it("matches JSON, with parameters and in any case", () => {
    for (const header of [
      "application/json",
      "application/json; charset=utf-8",
      "Application/JSON",
      "  application/json  ",
      "application/merge-patch+json",
      "application/ld+json; charset=utf-8",
    ]) {
      expect(isJsonBodyRequest(header), header).toBe(true);
    }
  });

  it("does not match an upload, a form post, or a missing header", () => {
    for (const header of [
      "multipart/form-data; boundary=----x",
      "application/x-www-form-urlencoded",
      "application/octet-stream",
      "text/plain",
      "image/jpeg",
      "application/jsonish",
      "",
      null,
      undefined,
    ]) {
      expect(isJsonBodyRequest(header), String(header)).toBe(false);
    }
  });
});

describe("bodyLimitBytesFor", () => {
  it("gives JSON the small cap and everything else the upload cap", () => {
    expect(bodyLimitBytesFor("application/json")).toBe(JSON_BODY_LIMIT_BYTES);
    expect(bodyLimitBytesFor("multipart/form-data; boundary=x")).toBe(UPLOAD_BODY_LIMIT_BYTES);
    expect(bodyLimitBytesFor(null)).toBe(UPLOAD_BODY_LIMIT_BYTES);
  });

  it("leaves real uploads far more room than JSON writes", () => {
    expect(JSON_BODY_LIMIT_BYTES).toBeLessThan(UPLOAD_BODY_LIMIT_BYTES);
    // A 30 s 720p video moment (45 MB, uploadValidation.js) plus its multipart envelope still fits.
    expect(UPLOAD_BODY_LIMIT_BYTES).toBeGreaterThan(45 * 1024 * 1024);
  });
});

// The wiring as web/__create/index.ts has it: one middleware that picks the cap from the content-type.
function serverWithBodyLimits() {
  const overBodyLimit = (c) => c.json({ error: "Body size limit exceeded" }, 413);
  const uploadBodyLimit = bodyLimit({ maxSize: UPLOAD_BODY_LIMIT_BYTES, onError: overBodyLimit });
  const jsonBodyLimit = bodyLimit({ maxSize: JSON_BODY_LIMIT_BYTES, onError: overBodyLimit });
  const app = new Hono();
  for (const method of ["post", "put", "patch"]) {
    app[method]("*", (c, next) =>
      isJsonBodyRequest(c.req.header("content-type")) ? jsonBodyLimit(c, next) : uploadBodyLimit(c, next)
    );
  }
  app.all("*", async (c) => c.json({ read: (await c.req.arrayBuffer()).byteLength }));
  return app;
}

const post = (app, { type, bytes, method = "POST" }) =>
  app.request("/api/anything", {
    method,
    headers: type ? { "content-type": type } : {},
    body: "x".repeat(bytes),
  });

describe("the server's body limits", () => {
  it("refuses a JSON body over 1 MB with 413, before any handler reads it", async () => {
    const app = serverWithBodyLimits();
    const res = await post(app, { type: "application/json", bytes: JSON_BODY_LIMIT_BYTES + 1 });

    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "Body size limit exceeded" });
  });

  it("accepts the JSON writes the app actually sends", async () => {
    const app = serverWithBodyLimits();
    const res = await post(app, { type: "application/json; charset=utf-8", bytes: 64 * 1024 });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ read: 64 * 1024 });
  });

  it("still accepts an upload that is far larger than the JSON cap", async () => {
    const app = serverWithBodyLimits();
    const res = await post(app, { type: "multipart/form-data; boundary=----x", bytes: 4 * 1024 * 1024 });

    expect(res.status).toBe(200);
  });

  it("applies the JSON cap on PUT and PATCH too", async () => {
    for (const method of ["PUT", "PATCH"]) {
      const app = serverWithBodyLimits();
      const res = await post(app, {
        method,
        type: "application/json",
        bytes: JSON_BODY_LIMIT_BYTES + 1,
      });
      expect(res.status, method).toBe(413);
    }
  });

  it("leaves GET alone", async () => {
    const app = serverWithBodyLimits();
    const res = await app.request("/api/anything", { method: "GET" });

    expect(res.status).toBe(200);
  });
});
