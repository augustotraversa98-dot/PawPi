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

// ─────────────────────────────────────────────────────────────────────────────
// TELLING A SENDER THEIR ADDRESS HAS EXPIRED (0224).
//
// An expiring address would otherwise lose records silently, which is the one thing this feature must never do: the
// vendor takes delivery before PawPi is asked anything, so an expired address cannot be refused at the door, and the
// clinic that sends a certificate three weeks late hears nothing at all. So we answer — but ONLY for a token that was
// really issued (app_inbound_address_known). A guessed address still gets the same silence it always got.

/** How long an address may last. The owner picks one; anything else is not offered. */
export const INBOUND_EXPIRY_DAYS = Object.freeze([7, 30, 90]);
/** What a new address gets when the owner has not said otherwise — long enough to forward a stack of old paperwork. */
export const DEFAULT_INBOUND_EXPIRY_DAYS = 30;

/** One of the offered lifetimes, or null. Strings are accepted because this comes off a request body. */
export function expiryDaysFrom(value, fallback = DEFAULT_INBOUND_EXPIRY_DAYS) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return INBOUND_EXPIRY_DAYS.includes(n) ? n : fallback;
}

// Headers that mean "this was sent by a machine". Replying to one of these is how a mail loop starts: our notice
// bounces off their auto-responder, which bounces off ours, a few thousand times.
const AUTOMATED_HEADERS = /^(auto-submitted|x-auto-response-suppress|list-unsubscribe|list-id|precedence)$/i;
const AUTOMATED_SENDERS = /(^|[.\-_+])(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce[sd]?|notifications?)@/i;

/** The message's headers as a flat lowercase map, whichever shape the vendor used. */
function headerMap(raw) {
  const out = {};
  if (Array.isArray(raw)) {
    for (const h of raw) {
      const name = String(h?.name || "").toLowerCase();
      if (name) out[name] = String(h?.value ?? "");
    }
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) out[String(k).toLowerCase()] = String(v ?? "");
  }
  return out;
}

/**
 * Is it safe and useful to tell this sender their address has expired?
 *
 * No to anything automated (a loop), no to our own domains (we would be writing to ourselves), and no when there is
 * no human address to answer. The caller has already established that the token was a real one.
 */
export function shouldTellSender({ from, headers, domain, sendingDomain } = {}) {
  const raw = String(from || "").trim().toLowerCase();
  const address = raw.includes("<") ? raw.slice(raw.lastIndexOf("<") + 1, raw.lastIndexOf(">")) : raw;
  if (!address || !address.includes("@") || /\s/.test(address)) return null;
  if (AUTOMATED_SENDERS.test(address)) return null;

  const at = address.lastIndexOf("@");
  const host = address.slice(at + 1);
  // Never answer ourselves: the receiving domain, the sending domain, or anything under them.
  for (const ours of [domain, sendingDomain]) {
    const d = String(ours || "").toLowerCase();
    if (d && (host === d || host.endsWith(`.${d}`) || d.endsWith(`.${host}`))) return null;
  }

  const map = headerMap(headers);
  for (const [name, value] of Object.entries(map)) {
    if (!AUTOMATED_HEADERS.test(name)) continue;
    // `Auto-Submitted: no` is the one value that means "a person sent this".
    if (name.toLowerCase() === "auto-submitted" && value.trim().toLowerCase() === "no") continue;
    if (name.toLowerCase() === "precedence" && !/bulk|list|junk|auto/i.test(value)) continue;
    return null;
  }
  return address;
}

/**
 * What that reply says. Both languages in one message, like a 429: the clinic's language is unknown and guessing it
 * from an email address is worse than saying it twice.
 *
 * It names no pet, no owner and no date — someone who wrote to the address already knows the address, and nothing
 * more is theirs to learn.
 */
export function expiredNotice() {
  return {
    subject: "This PawPi address has expired / Esta dirección de PawPi venció",
    text: [
      "Esta dirección de PawPi venció y ya no recibe correos, así que lo que enviaste no llegó a la historia clínica.",
      "Pedile al dueño de la mascota una dirección nueva desde la app y volvé a enviarlo.",
      "",
      "This PawPi address has expired and no longer accepts mail, so what you sent did not reach the pet's records.",
      "Ask the pet's owner for a new address from the app and send it again.",
    ].join("\n"),
  };
}
