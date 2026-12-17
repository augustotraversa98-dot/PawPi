import sql from "@/app/api/utils/sql";
import { withTransaction, setCurrentUserId } from "@/app/api/utils/requestContext";
import { safeNotifyIsolated } from "@/app/api/utils/notify";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { arrivedBody } from "@/app/api/utils/recordImports";
import {
  inboundConfig,
  verifyInboundSignature,
  listInboundAttachments,
  downloadAttachment,
  recipientsOf,
  tokenFromAddress,
  shouldTellSender,
  expiredNotice,
} from "@/app/api/utils/email/inbound";
import { sendEmail } from "@/app/api/utils/email";
import { storeInboundAttachment } from "@/app/api/utils/email/inboundStore";

// POST /api/email/inbound — a message arrived at a pet's forwarding address (0221).
//
// This endpoint is called by the mail vendor, NOT by a signed-in person, so there is no auth()/identity wrapper.
// Security is the SIGNATURE: the Svix headers are verified against EMAIL_INBOUND_SECRET over the RAW body before any
// field is trusted, and only then is anything looked up. An unverified delivery changes nothing and says nothing.
//
// WHAT IT DOES, in order:
//   1. verify the signature, and that this is an `email.received` event;
//   2. resolve the recipient address to a pet, through app_inbound_address_pet (DEFINER — the caller has no identity
//      in scope and must not be given one before we know whose message this is);
//   3. store each attachment that is a document in that pet's private media, after checking its bytes really are
//      what they claim (utils/email/inboundStore — these bytes came from a stranger);
//   4. save it in that pet's Documents and park it as `pending`, then tell the owner once.
//
// WHAT IT DELIBERATELY DOES NOT DO: read the documents. Reading sends a file to Anthropic, and whether that is
// allowed is a PERSON's answer (Apple 5.1.2(i)) that lives in the app, not on the server — so a document that arrives
// while nobody is looking waits as `pending` until its owner opens their history and the app asks for it
// (POST /api/vet-record/imports/:id/read). It also means we never pay for a read of something nobody wanted.
//
// AN ADDRESS THAT WAS NEVER ISSUED IS ACKNOWLEDGED (200) and nothing else: a guessed address must be
// indistinguishable from a real one that has nothing to say.
//
// AN EXPIRED OR REPLACED ONE IS DIFFERENT (0224). The vendor takes delivery before we are asked anything, so such a
// message cannot be refused at the door — and a clinic that forwards a certificate to last month's address would
// otherwise hear nothing while the record quietly goes nowhere. So the sender is told, once per address per day, and
// never if the message came from a machine (that is how mail loops start). It still reveals nothing: no pet, no
// owner, no date — only that this address, which the sender already had, no longer works.
//
// Everything else that goes wrong after a good signature is also a 200 — the vendor would otherwise redeliver the
// same message forever, and a stored file is not lost by us saying "fine".

const DOCUMENT_CATEGORY = "other";

async function ingestOne({ attachment, petId, ownerUserId, from, subject }) {
  const bytes = await downloadAttachment(attachment);
  if (!bytes) return null;

  const stored = await storeInboundAttachment({
    petId,
    bytes,
    contentType: attachment.content_type,
    filename: attachment.filename,
  });
  if (stored.error) return null;

  const filename = String(attachment.filename || "document").slice(0, 255);
  return withTransaction(async () => {
    // Everything below is written AS THE OWNER, so the owner-scoped policies on both tables are the ones that decide.
    await setCurrentUserId(ownerUserId);
    const [document] = await sql`
      INSERT INTO vet_documents (
        pet_id, owner_user_id, name, document_type, file_url, document_date, category,
        created_by_user_id, created_by_role
      ) VALUES (
        ${petId}, ${ownerUserId}, ${filename.replace(/\.[^./\\]+$/, "").slice(0, 120) || "Document"},
        ${DOCUMENT_CATEGORY}, ${stored.key}, now()::date, ${DOCUMENT_CATEGORY}, ${ownerUserId}, 'owner'
      )
      RETURNING id
    `;
    const [parked] = await sql`
      INSERT INTO pet_record_imports (
        owner_user_id, pet_id, source, filename, source_detail, document_id, status
      ) VALUES (
        ${ownerUserId}, ${petId}, 'email', ${filename}, ${(from || subject || null)?.slice(0, 255) ?? null},
        ${document.id}, 'pending'
      )
      RETURNING id
    `;
    return parked.id;
  });
}

/**
 * Tell the sender their address has expired — once per address per day, never to a machine.
 *
 * Returns true only if a message actually went out. Everything here is best-effort: sendEmail never throws, and a
 * notice we could not send must not stop the 200 that keeps the vendor from redelivering forever.
 */
async function tellSenderItExpired({ token, data, cfg, request }) {
  const to = shouldTellSender({
    from: data?.from,
    headers: data?.headers,
    domain: cfg.domain,
    sendingDomain: String(process.env.EMAIL_FROM || "").split("@").pop()?.replace(/>$/, "") || "",
  });
  if (!to) return false;

  // Keyed on the ADDRESS, not the sender: a clinic re-sending the same stack hears once, and the notice can never be
  // pointed at a third party in volume.
  const limited = await enforceRateLimit("inbound_expired_notice", request, {
    subject: `inbound-expired:${token}`,
  });
  if (limited) return false;

  const { subject, text } = expiredNotice();
  const { sent } = await sendEmail({
    to,
    subject,
    text,
    noReply: true,
    // So the next server in the chain knows this is already an automatic reply and does not answer it.
    headers: { "Auto-Submitted": "auto-replied" },
  });
  return Boolean(sent);
}

async function POST(request) {
  const cfg = inboundConfig();
  if (!cfg) {
    // Dormant: nothing can be verified, so nothing can be trusted.
    return Response.json({ error: "Receiving isn't set up yet" }, { status: 503 });
  }

  let rawBody = "";
  try {
    rawBody = await request.text();
    const headers = Object.fromEntries(request.headers.entries());
    const verified = verifyInboundSignature({ rawBody, headers, secret: cfg.secret });
    if (!verified.ok) {
      // Never say which part was wrong beyond this, and never log the body: it is somebody's mail.
      console.error("[POST /api/email/inbound] refused:", verified.reason);
      return Response.json({ error: "rejected" }, { status: 401 });
    }

    const event = rawBody ? JSON.parse(rawBody) : {};
    if (event?.type !== "email.received") {
      return Response.json({ ok: true, ignored: "unsupported_event" });
    }
    const data = event.data ?? {};

    // The ceiling on the whole feature, before anything is looked up: this is what stops a flood of guessed addresses
    // from costing us, and it is deliberately cheap to check.
    const flooded = await enforceRateLimit("inbound_email_all_daily", request, { subject: "inbound-email:all" });
    if (flooded) return flooded;

    let pet = null;
    const known = [];
    for (const address of recipientsOf(data)) {
      const token = tokenFromAddress(address, cfg.domain);
      if (!token) continue;
      const [row] = await sql`SELECT * FROM app_inbound_address_pet(${token})`;
      if (row?.pet_id) {
        pet = { petId: row.pet_id, ownerUserId: row.owner_user_id, token };
        break;
      }
      known.push(token);
    }

    // Nothing live. If one of these tokens was a REAL address once (expired, or the owner replaced it), the sender is
    // a clinic whose mail just went nowhere — tell them, or the record is lost in silence. A token that was never
    // issued is still met with nothing at all.
    if (!pet) {
      for (const token of known) {
        const [row] = await sql`SELECT app_inbound_address_known(${token}) AS known`;
        if (!row?.known) continue;
        if (await tellSenderItExpired({ token, data, cfg, request })) {
          return Response.json({ ok: true, ignored: "expired_address", told: true });
        }
        return Response.json({ ok: true, ignored: "expired_address" });
      }
      return Response.json({ ok: true, ignored: "unknown_address" });
    }

    // And per dog, now that we know which one: a stack from one clinic cannot spend everyone else's allowance.
    const limited = await enforceRateLimit("inbound_email", request, { subject: `inbound-email:pet:${pet.petId}` });
    if (limited) return limited;

    const attachments = await listInboundAttachments(data.email_id, cfg);
    if (attachments.length === 0) {
      return Response.json({ ok: true, ignored: "nothing_to_take" });
    }

    let saved = 0;
    for (const attachment of attachments) {
      try {
        if (await ingestOne({ ...pet, attachment, from: data.from, subject: data.subject })) saved += 1;
      } catch (e) {
        console.error("[POST /api/email/inbound] one attachment failed:", e?.message);
      }
    }

    if (saved > 0) {
      await withTransaction(async () => {
        await setCurrentUserId(pet.ownerUserId);
        await sql`
          UPDATE pet_inbound_addresses SET last_used_at = now()
          WHERE token = ${pet.token} AND owner_user_id = ${pet.ownerUserId}
        `;
        const [row] = await sql`
          SELECT p.name, app_recipient_locale(${pet.ownerUserId}) AS locale FROM pets p WHERE p.id = ${pet.petId}
        `;
        // One notification for the message, not one per attachment.
        await safeNotifyIsolated({
          recipient: pet.ownerUserId,
          actor: null,
          type: "record_import_ready",
          subjectRef: String(pet.petId),
          body: arrivedBody(row?.locale, { petName: row?.name, count: saved }),
        });
      });
    }

    return Response.json({ ok: true, saved });
  } catch (error) {
    console.error("[POST /api/email/inbound] Error:", error?.message);
    // 200 on purpose, after a good signature: a redelivery would repeat whatever just failed, and anything we did
    // store is already in the owner's Documents.
    return Response.json({ ok: true, error: "handling_failed" });
  }
}

export { POST };
