import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import crypto from "node:crypto";

// The inbound-mail webhook (0221). What this pins down: an unsigned delivery changes nothing, a guessed address is
// answered exactly like a real one with nothing to say, a stored attachment lands in the OWNER's Documents as
// `pending`, and the webhook NEVER reads a document (that needs a person's permission, which lives in the app).

import { POST } from "./route";
import sql from "@/app/api/utils/sql";
import { setCurrentUserId } from "@/app/api/utils/requestContext";
import { safeNotifyIsolated } from "@/app/api/utils/notify";
import { listInboundAttachments, downloadAttachment } from "@/app/api/utils/email/inbound";
import { storeInboundAttachment } from "@/app/api/utils/email/inboundStore";
import { sendEmail } from "@/app/api/utils/email";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";

vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/requestContext", () => ({
  withTransaction: vi.fn(async (fn) => fn()),
  setCurrentUserId: vi.fn(async () => {}),
}));
vi.mock("@/app/api/utils/notify", () => ({ safeNotifyIsolated: vi.fn(async () => 1) }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn(async () => null) }));
vi.mock("@/app/api/utils/email/inboundStore", () => ({ storeInboundAttachment: vi.fn() }));
vi.mock("@/app/api/utils/email", () => ({ sendEmail: vi.fn(async () => ({ sent: true, id: "m_1" })) }));
vi.mock("@/app/api/utils/email/inbound", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, listInboundAttachments: vi.fn(), downloadAttachment: vi.fn() };
});

const SECRET = `whsec_${Buffer.from("a-test-secret-of-some-length-here").toString("base64")}`;
const DOMAIN = "inbox.pawpi.info";
const TOKEN = "abcdefghijklmnopqrstuvwxyz";

function delivery(event, { secret = SECRET, at = Math.floor(Date.now() / 1000) } = {}) {
  const body = JSON.stringify(event);
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const signature = crypto.createHmac("sha256", key).update(`msg_1.${at}.${body}`).digest("base64");
  return new Request("http://localhost/api/email/inbound", {
    method: "POST",
    body,
    headers: {
      "svix-id": "msg_1",
      "svix-timestamp": String(at),
      "svix-signature": `v1,${signature}`,
    },
  });
}

const RECEIVED = {
  type: "email.received",
  data: {
    email_id: "e_1",
    from: "vet@clinic.example",
    to: [`pawpi-${TOKEN}@${DOMAIN}`],
    subject: "Buddy's vaccination certificate",
  },
};

/** sql`` is one mock for every statement: answer by what the statement asks for. */
function sqlAnswers({ address = { pet_id: 3, owner_user_id: 7 }, documentId = 55, known = false } = {}) {
  sql.mockImplementation(async (strings) => {
    const text = Array.isArray(strings) ? strings.join(" ") : String(strings);
    if (text.includes("app_inbound_address_known")) return [{ known }];
    if (text.includes("app_inbound_address_pet")) return address ? [address] : [];
    if (text.includes("INSERT INTO vet_documents")) return [{ id: documentId }];
    if (text.includes("INSERT INTO pet_record_imports")) return [{ id: 99 }];
    if (text.includes("FROM pets p")) return [{ name: "Buddy", locale: "en" }];
    return [];
  });
}

const statements = () => sql.mock.calls.map((c) => (Array.isArray(c[0]) ? c[0].join(" ") : String(c[0])));

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("EMAIL_INBOUND_SECRET", SECRET);
  vi.stubEnv("EMAIL_INBOUND_DOMAIN", DOMAIN);
  sqlAnswers();
  enforceRateLimit.mockImplementation(async () => null);
  sendEmail.mockResolvedValue({ sent: true, id: "m_1" });
  listInboundAttachments.mockResolvedValue([
    { id: "a1", filename: "certificate.pdf", content_type: "application/pdf", download_url: "https://cdn/1" },
  ]);
  downloadAttachment.mockResolvedValue(new Uint8Array([1, 2, 3]));
  storeInboundAttachment.mockResolvedValue({ key: "pets/3/x.pdf", mimeType: "application/pdf" });
});

describe("POST /api/email/inbound", () => {
  it("503 while receiving is not set up, and nothing is looked up", async () => {
    vi.stubEnv("EMAIL_INBOUND_SECRET", "");
    const res = await POST(delivery(RECEIVED));
    expect(res.status).toBe(503);
    expect(sql).not.toHaveBeenCalled();
  });

  it("401 for a delivery that is not signed, before anything is looked up", async () => {
    const res = await POST(new Request("http://localhost/api/email/inbound", { method: "POST", body: "{}" }));
    expect(res.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
    expect(listInboundAttachments).not.toHaveBeenCalled();
  });

  it("401 for a signature from another secret", async () => {
    const other = `whsec_${Buffer.from("a-completely-different-secret").toString("base64")}`;
    const res = await POST(delivery(RECEIVED, { secret: other }));
    expect(res.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("acknowledges an event it does not handle without touching anything", async () => {
    const res = await POST(delivery({ type: "email.delivered", data: {} }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ignored: "unsupported_event" });
    expect(sql).not.toHaveBeenCalled();
  });

  it("answers a guessed address exactly like a real one with nothing to say", async () => {
    sqlAnswers({ address: null });
    const res = await POST(delivery(RECEIVED));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ignored: "unknown_address" });
    expect(listInboundAttachments).not.toHaveBeenCalled();
    expect(storeInboundAttachment).not.toHaveBeenCalled();
  });

  it("takes nothing from a message whose files are not paperwork", async () => {
    listInboundAttachments.mockResolvedValue([]);
    const res = await POST(delivery(RECEIVED));
    expect(await res.json()).toEqual({ ok: true, ignored: "nothing_to_take" });
    expect(safeNotifyIsolated).not.toHaveBeenCalled();
  });

  it("stores the attachment for the pet, saves it in the owner's Documents and parks it as pending", async () => {
    const res = await POST(delivery(RECEIVED));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, saved: 1 });

    expect(storeInboundAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ petId: 3, filename: "certificate.pdf", contentType: "application/pdf" }),
    );
    // Written as the OWNER, so the owner-scoped policies are the ones that decide.
    expect(setCurrentUserId).toHaveBeenCalledWith(7);

    const parked = statements().find((s) => s.includes("INSERT INTO pet_record_imports"));
    expect(parked).toContain("'email'");
    expect(parked).toContain("'pending'");
    const document = statements().find((s) => s.includes("INSERT INTO vet_documents"));
    expect(document).toBeTruthy();
  });

  it("never reads the document: that needs a person's permission, which lives in the app", async () => {
    await POST(delivery(RECEIVED));
    const all = statements().join(" ");
    expect(all).not.toContain("proposal");
    expect(all).not.toContain("'review'");
  });

  it("tells the owner once for the whole message, not once per file", async () => {
    listInboundAttachments.mockResolvedValue([
      { id: "a1", filename: "one.pdf", content_type: "application/pdf", download_url: "https://cdn/1" },
      { id: "a2", filename: "two.pdf", content_type: "application/pdf", download_url: "https://cdn/2" },
    ]);
    const res = await POST(delivery(RECEIVED));
    expect(await res.json()).toEqual({ ok: true, saved: 2 });
    expect(safeNotifyIsolated).toHaveBeenCalledTimes(1);
    expect(safeNotifyIsolated).toHaveBeenCalledWith(
      expect.objectContaining({ recipient: 7, actor: null, type: "record_import_ready", subjectRef: "3" }),
    );
  });

  it("a file the storage refused is skipped, and the rest of the message still lands", async () => {
    listInboundAttachments.mockResolvedValue([
      { id: "a1", filename: "one.pdf", content_type: "application/pdf", download_url: "https://cdn/1" },
      { id: "a2", filename: "two.pdf", content_type: "application/pdf", download_url: "https://cdn/2" },
    ]);
    storeInboundAttachment
      .mockResolvedValueOnce({ error: "file_type" })
      .mockResolvedValueOnce({ key: "pets/3/y.pdf", mimeType: "application/pdf" });

    const res = await POST(delivery(RECEIVED));
    expect(await res.json()).toEqual({ ok: true, saved: 1 });
  });

  it("acknowledges after a good signature even when handling fails, so the vendor stops redelivering", async () => {
    listInboundAttachments.mockRejectedValue(new Error("vendor down"));
    const res = await POST(delivery(RECEIVED));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, error: "handling_failed" });
  });

  // ── Expiry (0224) ──────────────────────────────────────────────────────────
  // The failure this prevents: the clinic forwards a certificate to last month's address, the vendor takes delivery
  // before we are asked anything, and the record goes nowhere with nobody told.

  it("tells the sender when the address was real but has expired", async () => {
    sqlAnswers({ address: null, known: true });
    const res = await POST(delivery(RECEIVED));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ignored: "expired_address", told: true });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const sent = sendEmail.mock.calls[0][0];
    expect(sent.to).toBe("vet@clinic.example");
    expect(sent.headers).toEqual({ "Auto-Submitted": "auto-replied" });
    // Nothing of the owner's is in it: not the pet, not a name, not a date.
    expect(`${sent.subject} ${sent.text}`).not.toContain("Buddy");
    // And nothing was fetched or stored for an address that no longer works.
    expect(listInboundAttachments).not.toHaveBeenCalled();
    expect(storeInboundAttachment).not.toHaveBeenCalled();
  });

  it("says nothing at all about an address that was never issued", async () => {
    sqlAnswers({ address: null, known: false });
    const res = await POST(delivery(RECEIVED));

    expect(await res.json()).toEqual({ ok: true, ignored: "unknown_address" });
    // A guess must stay indistinguishable from a real address with nothing to say: a reply would let somebody fish.
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("does not answer a machine, which is how a mail loop starts", async () => {
    sqlAnswers({ address: null, known: true });
    const res = await POST(
      delivery({ ...RECEIVED, data: { ...RECEIVED.data, from: "no-reply@clinic.example" } }),
    );

    expect(await res.json()).toEqual({ ok: true, ignored: "expired_address" });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("tells one address only so often, so a re-sent stack is answered once", async () => {
    sqlAnswers({ address: null, known: true });
    enforceRateLimit.mockImplementation(async (bucket) =>
      bucket === "inbound_expired_notice" ? Response.json({ error: "rate_limited" }, { status: 429 }) : null,
    );

    const res = await POST(delivery(RECEIVED));
    // Still a 200 to the vendor: the notice is a courtesy, not the point of the request.
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ignored: "expired_address" });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("counts a message against its own dog, not against everybody", async () => {
    await POST(delivery(RECEIVED));
    const buckets = enforceRateLimit.mock.calls.map(([bucket, , opts]) => [bucket, opts?.subject]);
    expect(buckets).toContainEqual(["inbound_email", "inbound-email:pet:3"]);
    // The whole-feature ceiling is still there, and still checked before anything is looked up.
    expect(buckets).toContainEqual(["inbound_email_all_daily", "inbound-email:all"]);
  });
});
