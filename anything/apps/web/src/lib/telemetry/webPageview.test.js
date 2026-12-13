import { describe, it, expect, vi } from "vitest";
import { pageviewEvent, deviceTypeFromUserAgent, referringDomain, handlePageview } from "./webPageview.js";
import { uuidv7, trackingDeclined } from "./usePublicPageview.js";

const SID = "0193b2c4-5d6e-7f80-9a1b-2c3d4e5f6a7b";
const UA_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const UA_DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36";

describe("pageviewEvent", () => {
  it("builds a minimal anonymous $pageview for a public page", () => {
    const e = pageviewEvent(
      { sid: SID, path: "/negocios/veterinarias/", ref: "https://www.google.com/search?q=secret", utm: { utm_source: "ig", evil: "x" }, lang: "en" },
      { userAgent: UA_IPHONE, now: new Date("2026-12-13T12:00:00Z") },
    );
    expect(e).toEqual({
      event: "$pageview",
      distinct_id: SID,
      timestamp: "2026-12-13T12:00:00.000Z",
      properties: {
        $session_id: SID,
        $current_url: "https://www.pawpi.info/negocios/veterinarias",
        $host: "www.pawpi.info",
        $pathname: "/negocios/veterinarias",
        $referrer: "https://www.google.com/",
        $referring_domain: "www.google.com",
        $device_type: "Mobile",
        page_lang: "en",
        utm_source: "ig",
        source: "web",
      },
    });
    expect(JSON.stringify(e)).not.toContain("secret");
  });

  it.each(["/p/tag/abc123", "/p/card/abc", "/account/signin", "/provider", "/moderation", "/shared-record/x", "/vet-invite/x", "relative"])(
    "drops non-public path %s",
    (path) => {
      expect(pageviewEvent({ sid: SID, path }, { userAgent: UA_DESKTOP })).toBeNull();
    },
  );

  it("drops bots, bad session ids and junk bodies", () => {
    expect(pageviewEvent({ sid: SID, path: "/" }, { userAgent: "Googlebot/2.1" })).toBeNull();
    expect(pageviewEvent({ sid: "not-a-uuid", path: "/" }, { userAgent: UA_DESKTOP })).toBeNull();
    expect(pageviewEvent(null, { userAgent: UA_DESKTOP })).toBeNull();
    expect(pageviewEvent("x", { userAgent: UA_DESKTOP })).toBeNull();
  });

  it("marks direct traffic and drops our own host as referrer", () => {
    for (const ref of ["", "https://www.pawpi.info/privacy", "not a url"]) {
      const e = pageviewEvent({ sid: SID, path: "/", ref }, { userAgent: UA_DESKTOP });
      expect(e.properties.$referring_domain).toBe("$direct");
      expect(e.properties.$device_type).toBe("Desktop");
    }
  });
});

describe("helpers", () => {
  it("reduces user agents to a device type", () => {
    expect(deviceTypeFromUserAgent("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe("Tablet");
    expect(deviceTypeFromUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari")).toBe("Mobile");
    expect(deviceTypeFromUserAgent("")).toBeNull();
  });
  it("keeps only the referrer host", () => {
    expect(referringDomain("https://L.Instagram.com/?u=x")).toBe("l.instagram.com");
    expect(referringDomain("https://pawpi.info/")).toBe("");
  });
  it("makes UUIDv7 session ids the server accepts", () => {
    const id = uuidv7(Date.UTC(2026, 11, 13));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(pageviewEvent({ sid: id, path: "/" }, { userAgent: UA_DESKTOP })).not.toBeNull();
  });
  it("honours Global Privacy Control and Do Not Track", () => {
    expect(trackingDeclined({ globalPrivacyControl: true })).toBe(true);
    expect(trackingDeclined({ doNotTrack: "1" })).toBe(true);
    expect(trackingDeclined({ doNotTrack: "0" })).toBe(false);
  });
});

describe("handlePageview", () => {
  const req = (body, headers = {}) =>
    new Request("https://www.pawpi.info/api/telemetry/pageview", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "user-agent": UA_DESKTOP, "x-forwarded-for": "203.0.113.9", ...headers },
    });
  const make = (env = {}) => ({
    env: () => env,
    posthog: { capture: vi.fn() },
    limiter: { hit: vi.fn(() => true) },
  });

  it("forwards a valid view and answers 204", async () => {
    const d = make();
    const res = await handlePageview(req({ sid: SID, path: "/" }), d);
    expect(res.status).toBe(204);
    expect(d.posthog.capture).toHaveBeenCalledTimes(1);
  });
  it("accepts and discards when switched off, invalid, or bad JSON", async () => {
    for (const [d, body] of [
      [make({ POSTHOG_WEB_ENABLED: "false" }), { sid: SID, path: "/" }],
      [make(), { sid: SID, path: "/p/tag/x" }],
      [make(), "{nope"],
    ]) {
      const res = await handlePageview(req(body), d);
      expect(res.status).toBe(204);
      expect(d.posthog.capture).not.toHaveBeenCalled();
    }
  });
  it("rate limits and rejects big bodies", async () => {
    const d = make();
    d.limiter.hit = () => false;
    expect((await handlePageview(req({ sid: SID, path: "/" }), d)).status).toBe(429);
    expect((await handlePageview(req({ sid: SID, path: "/", ref: "x".repeat(3000) }), make())).status).toBe(413);
  });
});
