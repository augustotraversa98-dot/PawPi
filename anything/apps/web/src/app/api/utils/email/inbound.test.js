import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import crypto from "node:crypto";

// Receiving a message (0221). The two things that must be exactly right: a delivery is only believed when it is
// really signed over this exact body, and an address only resolves when it is one we issued.

import {
  inboundConfig,
  inboundAddressFor,
  newInboundToken,
  tokenFromAddress,
  recipientsOf,
  verifyInboundSignature,
  isWantedAttachment,
  listInboundAttachments,
  downloadAttachment,
  INBOUND_LIMITS,
  SIGNATURE_TOLERANCE_SECONDS,
  expiryDaysFrom,
  shouldTellSender,
  expiredNotice,
  INBOUND_EXPIRY_DAYS,
  DEFAULT_INBOUND_EXPIRY_DAYS,
} from "./inbound";

const SECRET_BYTES = Buffer.from("a-test-secret-of-some-length-here");
const SECRET = `whsec_${SECRET_BYTES.toString("base64")}`;

function signed(body, { id = "msg_1", at = Math.floor(Date.now() / 1000), secret = SECRET } = {}) {
  const key = Buffer.from(String(secret).replace(/^whsec_/, ""), "base64");
  const signature = crypto.createHmac("sha256", key).update(`${id}.${at}.${body}`).digest("base64");
  return { "svix-id": id, "svix-timestamp": String(at), "svix-signature": `v1,${signature}` };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("inboundConfig", () => {
  it("is dormant until both the secret and the receiving domain are set", () => {
    vi.stubEnv("EMAIL_INBOUND_SECRET", "");
    vi.stubEnv("EMAIL_INBOUND_DOMAIN", "");
    expect(inboundConfig()).toBeNull();
    vi.stubEnv("EMAIL_INBOUND_SECRET", SECRET);
    expect(inboundConfig()).toBeNull();
    vi.stubEnv("EMAIL_INBOUND_DOMAIN", "Inbox.PawPi.info");
    expect(inboundConfig()).toMatchObject({ domain: "inbox.pawpi.info" });
  });
});

describe("the address", () => {
  it("is long enough that it cannot be guessed, and is all it needs to be", () => {
    const token = newInboundToken();
    expect(token).toMatch(/^[a-z2-7]{26}$/);
    expect(inboundAddressFor(token, "inbox.pawpi.info")).toBe(`pawpi-${token}@inbox.pawpi.info`);
    // Two addresses are never the same.
    expect(newInboundToken()).not.toBe(token);
  });

  it("reads the token back out of however an inbox spells the recipient", () => {
    const token = "abcdefghijklmnopqrstuvwxyz";
    const domain = "inbox.pawpi.info";
    expect(tokenFromAddress(`pawpi-${token}@${domain}`, domain)).toBe(token);
    expect(tokenFromAddress(`PawPi-${token.toUpperCase()}@${domain.toUpperCase()}`, domain)).toBe(token);
    expect(tokenFromAddress(`"A Clinic" <pawpi-${token}+vet@${domain}>`, domain)).toBe(token);
  });

  it("refuses anything that is not one of ours", () => {
    const domain = "inbox.pawpi.info";
    expect(tokenFromAddress("pawpi-abcdefghijklmnopqrstuvwxyz@evil.example", domain)).toBeNull();
    expect(tokenFromAddress("support@inbox.pawpi.info", domain)).toBeNull();
    expect(tokenFromAddress("pawpi-short@inbox.pawpi.info", domain)).toBeNull();
    expect(tokenFromAddress("pawpi-UPPER1!@inbox.pawpi.info", domain)).toBeNull();
    expect(tokenFromAddress("", domain)).toBeNull();
  });

  it("collects every address a message was delivered to", () => {
    expect(
      recipientsOf({ received_for: ["a@x"], to: "b@x, c@x", cc: ["d@x"], bcc: null, from: "nope@x" }),
    ).toEqual(["a@x", "b@x", "c@x", "d@x"]);
  });
});

describe("verifyInboundSignature", () => {
  const body = JSON.stringify({ type: "email.received", data: { email_id: "e1" } });

  it("accepts a real delivery of this exact body", () => {
    expect(verifyInboundSignature({ rawBody: body, headers: signed(body), secret: SECRET })).toEqual({ ok: true });
  });

  it("refuses a body that was changed after it was signed", () => {
    const headers = signed(body);
    const tampered = JSON.stringify({ type: "email.received", data: { email_id: "e2" } });
    expect(verifyInboundSignature({ rawBody: tampered, headers, secret: SECRET })).toEqual({
      ok: false,
      reason: "invalid_signature",
    });
  });

  it("refuses another secret's signature", () => {
    const headers = signed(body, { secret: `whsec_${Buffer.from("a-different-secret-entirely").toString("base64")}` });
    expect(verifyInboundSignature({ rawBody: body, headers, secret: SECRET }).ok).toBe(false);
  });

  it("refuses a replay from outside the tolerance, and accepts one inside it", () => {
    const now = Date.now();
    const old = Math.floor(now / 1000) - SIGNATURE_TOLERANCE_SECONDS - 1;
    expect(verifyInboundSignature({ rawBody: body, headers: signed(body, { at: old }), secret: SECRET, now })).toEqual(
      { ok: false, reason: "stale_timestamp" },
    );
    const recent = Math.floor(now / 1000) - 10;
    expect(
      verifyInboundSignature({ rawBody: body, headers: signed(body, { at: recent }), secret: SECRET, now }).ok,
    ).toBe(true);
  });

  it("refuses a delivery with no signature at all", () => {
    expect(verifyInboundSignature({ rawBody: body, headers: {}, secret: SECRET })).toEqual({
      ok: false,
      reason: "missing_signature",
    });
  });

  it("reads the webhook-* header names some accounts send instead", () => {
    const headers = signed(body);
    const renamed = {
      "webhook-id": headers["svix-id"],
      "webhook-timestamp": headers["svix-timestamp"],
      "webhook-signature": headers["svix-signature"],
    };
    expect(verifyInboundSignature({ rawBody: body, headers: renamed, secret: SECRET }).ok).toBe(true);
  });

  it("accepts when one of several signatures matches (a secret being rotated)", () => {
    const headers = signed(body);
    headers["svix-signature"] = `v1,someoldsignature ${headers["svix-signature"]}`;
    expect(verifyInboundSignature({ rawBody: body, headers, secret: SECRET }).ok).toBe(true);
  });
});

describe("what we take out of a message", () => {
  it("is paperwork, not a signature image or a calendar invite", () => {
    expect(isWantedAttachment({ filename: "card.pdf", content_type: "application/pdf", size: 1000 })).toBe(true);
    expect(isWantedAttachment({ filename: "photo.jpg", content_type: "image/jpeg", size: 1000 })).toBe(true);
    expect(isWantedAttachment({ filename: "logo.png", content_type: "image/png", content_disposition: "inline" })).toBe(false);
    expect(isWantedAttachment({ filename: "invite.ics", content_type: "text/calendar" })).toBe(false);
    expect(isWantedAttachment({ filename: "records.zip", content_type: "application/zip" })).toBe(false);
    expect(isWantedAttachment({ filename: "huge.pdf", content_type: "application/pdf", size: INBOUND_LIMITS.maxBytes + 1 })).toBe(false);
    expect(isWantedAttachment(null)).toBe(false);
  });

  it("is at most a handful of files, each of them one we can read", async () => {
    const attachments = Array.from({ length: 9 }, (_, i) => ({
      id: String(i),
      filename: `f${i}.pdf`,
      content_type: "application/pdf",
      size: 10,
    }));
    attachments.push({ id: "z", filename: "logo.png", content_type: "image/png", content_disposition: "inline" });
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ data: attachments }) }));

    const got = await listInboundAttachments("e1", { baseUrl: "https://api", apiKey: "k" }, fetchImpl);
    expect(got).toHaveLength(INBOUND_LIMITS.maxAttachments);
    expect(got.every((a) => a.filename.endsWith(".pdf"))).toBe(true);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://api/emails/receiving/e1/attachments");
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe("Bearer k");
  });

  it("is nothing at all when the vendor refuses the call", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false }));
    expect(await listInboundAttachments("e1", { baseUrl: "https://api", apiKey: "k" }, fetchImpl)).toEqual([]);
  });
});

describe("downloadAttachment", () => {
  const url = "https://inbound-cdn.example/file";

  it("reads the bytes behind the vendor's short-lived URL", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      headers: { get: () => "3" },
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    }));
    const bytes = await downloadAttachment({ download_url: url }, fetchImpl);
    expect(Array.from(bytes)).toEqual([1, 2, 3]);
  });

  it("refuses a file bigger than we accept, even when the metadata said otherwise", async () => {
    const big = new Uint8Array(INBOUND_LIMITS.maxBytes + 1);
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      headers: { get: () => null },
      arrayBuffer: async () => big.buffer,
    }));
    expect(await downloadAttachment({ download_url: url }, fetchImpl)).toBeNull();
  });

  it("is null when there is nothing to download", async () => {
    expect(await downloadAttachment({}, vi.fn())).toBeNull();
  });
});

// ── Expiry, and telling a sender their address is gone (0224) ────────────────

describe("expiryDaysFrom", () => {
  it("takes only the lifetimes the owner is offered", () => {
    for (const days of INBOUND_EXPIRY_DAYS) expect(expiryDaysFrom(days)).toBe(days);
    expect(expiryDaysFrom("90")).toBe(90);
  });

  it("falls back rather than inventing a lifetime nobody chose", () => {
    expect(expiryDaysFrom(45)).toBe(DEFAULT_INBOUND_EXPIRY_DAYS);
    expect(expiryDaysFrom("forever")).toBe(DEFAULT_INBOUND_EXPIRY_DAYS);
    expect(expiryDaysFrom(undefined)).toBe(DEFAULT_INBOUND_EXPIRY_DAYS);
    // A caller that insists on an explicit choice (PATCH) asks for no fallback at all.
    expect(expiryDaysFrom(45, null)).toBeNull();
    expect(expiryDaysFrom(undefined, null)).toBeNull();
  });
});

describe("shouldTellSender", () => {
  const ours = { domain: "inbox.pawpi.info", sendingDomain: "pawpi.info" };

  it("answers a person who wrote from a clinic", () => {
    expect(shouldTellSender({ from: "vet@clinic.example", ...ours })).toBe("vet@clinic.example");
    expect(shouldTellSender({ from: "Dr Vet <Vet@Clinic.example>", ...ours })).toBe("vet@clinic.example");
  });

  it("never answers a machine: that is how a mail loop starts", () => {
    for (const from of [
      "no-reply@clinic.example",
      "noreply@clinic.example",
      "do-not-reply@clinic.example",
      "mailer-daemon@clinic.example",
      "postmaster@clinic.example",
      "bounces@clinic.example",
    ]) {
      expect(shouldTellSender({ from, ...ours })).toBeNull();
    }
  });

  it("never answers an automatic message, whatever its address looks like", () => {
    const from = "vet@clinic.example";
    expect(shouldTellSender({ from, headers: { "Auto-Submitted": "auto-generated" }, ...ours })).toBeNull();
    expect(shouldTellSender({ from, headers: { Precedence: "bulk" }, ...ours })).toBeNull();
    expect(shouldTellSender({ from, headers: { "List-Unsubscribe": "<mailto:x@y>" }, ...ours })).toBeNull();
    // The vendor may hand headers over as a list instead of a map.
    expect(
      shouldTellSender({ from, headers: [{ name: "Auto-Submitted", value: "auto-replied" }], ...ours }),
    ).toBeNull();
    // `Auto-Submitted: no` is the one value that means a person sent it.
    expect(shouldTellSender({ from, headers: { "Auto-Submitted": "no" }, ...ours })).toBe(from);
    // An ordinary Precedence is not a reason to stay quiet.
    expect(shouldTellSender({ from, headers: { Precedence: "normal" }, ...ours })).toBe(from);
  });

  it("never answers ourselves", () => {
    expect(shouldTellSender({ from: "someone@inbox.pawpi.info", ...ours })).toBeNull();
    expect(shouldTellSender({ from: "augusto@pawpi.info", ...ours })).toBeNull();
    expect(shouldTellSender({ from: "x@mail.pawpi.info", ...ours })).toBeNull();
  });

  it("has nobody to answer when there is no real address", () => {
    expect(shouldTellSender({ from: "", ...ours })).toBeNull();
    expect(shouldTellSender({ from: "not-an-address", ...ours })).toBeNull();
    expect(shouldTellSender({ from: undefined, ...ours })).toBeNull();
  });
});

describe("expiredNotice", () => {
  it("says it in both languages, because the clinic's is unknown", () => {
    const { subject, text } = expiredNotice();
    expect(subject).toMatch(/expired/i);
    expect(subject).toMatch(/venci/i);
    expect(text).toMatch(/venció/);
    expect(text).toMatch(/expired/i);
  });

  it("tells the sender what to do, and nothing about the owner", () => {
    const { text } = expiredNotice();
    expect(text).toMatch(/dirección nueva/i);
    expect(text).toMatch(/new address/i);
    // No pet, no owner, no dates: whoever wrote already knew the address and learns nothing further.
    expect(text).not.toMatch(/pawpi-[a-z2-7]{16,}/);
  });
});
