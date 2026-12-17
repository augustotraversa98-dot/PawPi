import crypto from "node:crypto";

// email/inbound — receiving a message, not sending one (0221).
//
// Dormant behind keys, exactly like the send side: with EMAIL_INBOUND_SECRET unset nothing can be verified, so the
// webhook answers 503 and no message is ever acted on. EMAIL_INBOUND_DOMAIN is the receiving domain (an MX record of
// its own, e.g. inbox.pawpi.info — NOT the sending domain) and is what the owner's address is built from.

export function inboundConfig() {
  const secret = process.env.EMAIL_INBOUND_SECRET;
  const domain = process.env.EMAIL_INBOUND_DOMAIN;
  if (!secret || !domain) return null;
  return {
    secret,
    domain: domain.replace(/^@/, "").trim().toLowerCase(),
    apiKey: process.env.EMAIL_API_KEY || "",
    baseUrl: process.env.EMAIL_API_BASE_URL || "https://api.resend.com",
  };
}

/** The address a token answers at: pawpi-<token>@<receiving domain>. */
export function inboundAddressFor(token, domain) {
  return `pawpi-${token}@${domain}`;
}

/** 26 lowercase base32 characters ≈ 130 bits. Anyone who learns the address can put a document in front of an owner. */
export function newInboundToken() {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  const bytes = crypto.randomBytes(26);
  let out = "";
  for (const b of bytes) out += alphabet[b % 32];
  return out;
}

/**
 * The token in a recipient address, or null. Case and the +tag an inbox may add are ignored; anything else about the
 * address is not ours to interpret.
 */
export function tokenFromAddress(address, domain) {
  const raw = String(address || "").trim().toLowerCase();
  const inner = raw.includes("<") ? raw.slice(raw.lastIndexOf("<") + 1, raw.lastIndexOf(">")) : raw;
  const at = inner.lastIndexOf("@");
  if (at < 0 || inner.slice(at + 1) !== String(domain || "").toLowerCase()) return null;
  const local = inner.slice(0, at).split("+")[0];
  const match = /^pawpi-([a-z2-7]{16,64})$/.exec(local);
  return match ? match[1] : null;
}

/** Every address a message was delivered to, from the fields the vendor fills in. */
export function recipientsOf(data) {
  const out = [];
  for (const field of ["received_for", "to", "cc", "bcc"]) {
    const value = data?.[field];
    if (Array.isArray(value)) out.push(...value);
    else if (typeof value === "string" && value) out.push(...value.split(","));
  }
  return out.map((v) => String(v).trim()).filter(Boolean);
}

/** Svix tolerance: a replayed delivery older than this is refused even with a good signature. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/**
 * Is this really the mail vendor's delivery of this exact body? Svix signing, done by hand (the SDK is one more
 * dependency for thirty lines): HMAC-SHA256 over `<id>.<timestamp>.<raw body>` with the base64 secret, compared in
 * constant time against every version in the header.
 *
 * @param {{ rawBody: string, headers: Record<string,string>, secret: string, now?: number }} input
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function verifyInboundSignature({ rawBody, headers, secret, now = Date.now() }) {
  const get = (name) => headers?.[name] ?? headers?.[name.replace("svix-", "webhook-")] ?? "";
  const id = get("svix-id");
  const timestamp = get("svix-timestamp");
  const signatures = get("svix-signature");
  if (!id || !timestamp || !signatures) return { ok: false, reason: "missing_signature" };

  const sent = Number(timestamp);
  if (!Number.isFinite(sent)) return { ok: false, reason: "bad_timestamp" };
  if (Math.abs(Math.floor(now / 1000) - sent) > SIGNATURE_TOLERANCE_SECONDS) {
    return { ok: false, reason: "stale_timestamp" };
  }

  let key;
  try {
    key = Buffer.from(String(secret).replace(/^whsec_/, ""), "base64");
  } catch {
    return { ok: false, reason: "bad_secret" };
  }
  const expected = crypto
    .createHmac("sha256", key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest("base64");
  const expectedBytes = Buffer.from(expected);

  for (const entry of String(signatures).split(" ")) {
    const value = entry.includes(",") ? entry.slice(entry.indexOf(",") + 1) : entry;
    const given = Buffer.from(value);
    if (given.length === expectedBytes.length && crypto.timingSafeEqual(given, expectedBytes)) {
      return { ok: true };
    }
  }
  return { ok: false, reason: "invalid_signature" };
}

// What we are willing to take out of a message. A paper record is a photo or a PDF; everything else (a calendar
// invite, a signature image, a zip) is left where it is.
export const INBOUND_LIMITS = Object.freeze({
  maxAttachments: 5,
  maxBytes: 10 * 1024 * 1024, // the private-upload cap (MAX_PRIVATE_UPLOAD_BYTES)
  fetchTimeoutMs: 30000,
});

const WANTED_TYPES = /^(application\/pdf|image\/(jpeg|jpg|png|webp|heic|heif))$/;
const WANTED_NAMES = /\.(pdf|jpe?g|png|webp|heic|heif)$/i;

/** Is this attachment a document we can do something with? Inline signature images are not. */
export function isWantedAttachment(attachment) {
  if (!attachment) return false;
  if (String(attachment.content_disposition || "").toLowerCase() === "inline") return false;
  const type = String(attachment.content_type || "").toLowerCase();
  const name = String(attachment.filename || "");
  if (!WANTED_TYPES.test(type) && !WANTED_NAMES.test(name)) return false;
  const size = Number(attachment.size);
  return !Number.isFinite(size) || size <= INBOUND_LIMITS.maxBytes;
}

/**
 * The attachments of a received message, each with a short-lived download URL.
 * https://resend.com/docs/dashboard/receiving/attachments — the webhook carries metadata only, on purpose.
 */
export async function listInboundAttachments(emailId, cfg, fetchImpl = fetch) {
  const res = await fetchImpl(`${cfg.baseUrl}/emails/receiving/${encodeURIComponent(emailId)}/attachments`, {
    headers: { Authorization: `Bearer ${cfg.apiKey}` },
    signal: AbortSignal.timeout(INBOUND_LIMITS.fetchTimeoutMs),
  });
  if (!res?.ok) return [];
  const body = await res.json().catch(() => null);
  const list = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
  return list.filter(isWantedAttachment).slice(0, INBOUND_LIMITS.maxAttachments);
}

/** The attachment's bytes, or null. Capped: the URL is the vendor's, the file is a stranger's. */
export async function downloadAttachment(attachment, fetchImpl = fetch) {
  const url = attachment?.download_url;
  if (!url) return null;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(INBOUND_LIMITS.fetchTimeoutMs) });
  if (!res?.ok) return null;
  const declared = Number(res.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > INBOUND_LIMITS.maxBytes) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.byteLength > 0 && bytes.byteLength <= INBOUND_LIMITS.maxBytes ? bytes : null;
}
