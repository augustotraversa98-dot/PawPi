import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { redactEmail, sendEmail } from "@/app/api/utils/email";
import { summaryIdFrom, visitStaffGate } from "@/app/api/utils/visitAccess";
import {
  isMissingVisitTable,
  loadBusinessSummary,
  normalizeSummary,
  presentForBusiness,
  summaryIsEmpty,
  visitEmail,
  visitsUnavailableResponse,
} from "@/app/api/utils/visitSummaries";

// POST /api/providers/[id]/visit-summaries/[summaryId]/email → { summary, sent, to }
//
// Emails the summary to the pet's owner. A PawPi pet: the owner's account email (the business never sees it; `to` comes
// back redacted). A walk-in: the email the vet typed, and the message ends with an invitation to PawPi. The vet pressed
// "Send" on this exact summary, so that is the go-ahead; nothing is sent automatically.
// Rate limited per account (visit_email_*). Without EMAIL_API_KEY nothing goes out: { sent: false, reason }.

async function POST(request, ctx) {
  try {
    const gate = await visitStaffGate(ctx.params);
    if (gate instanceof Response) return gate;
    const id = summaryIdFrom(ctx.params);
    if (!id) return Response.json({ error: "Not found" }, { status: 404 });
    let row;
    try {
      row = await withSavepoint(() => loadBusinessSummary(gate.providerId, id));
    } catch (e) {
      if (isMissingVisitTable(e)) return visitsUnavailableResponse();
      throw e;
    }
    if (!row) return Response.json({ error: "Not found" }, { status: 404 });
    if (summaryIsEmpty(row.summary)) {
      return Response.json({ error: "Write the summary first", code: "empty_summary" }, { status: 400 });
    }

    let to = null;
    let clientName = row.client_name ?? null;
    const lang = row.language === "en" ? "en" : "es";
    if (row.owner_user_id != null) {
      const owners = await sql`
        SELECT email, NULLIF(BTRIM(full_name), '') AS full_name FROM user_profiles WHERE id = ${row.owner_user_id} LIMIT 1
      `;
      to = owners[0]?.email || null;
      clientName = owners[0]?.full_name ?? null;
    } else {
      to = row.client_email ?? null;
    }
    if (!to) {
      return Response.json({ error: "Add the owner's email first", code: "no_email" }, { status: 400 });
    }

    const limited =
      (await enforceRateLimit("visit_email", request, { userId: gate.userId })) ||
      (await enforceRateLimit("visit_email_daily", request, { userId: gate.userId }));
    if (limited) return limited;

    const providers = await sql`SELECT name FROM providers WHERE id = ${gate.providerId} LIMIT 1`;
    const { subject, text, html } = visitEmail({
      lang,
      clinicName: providers[0]?.name ?? null,
      clientName: clientName ? clientName.split(" ")[0] : null,
      petName: row.linked_pet_name ?? row.pet_name ?? null,
      visitDate: row.visit_date instanceof Date ? row.visit_date.toISOString().slice(0, 10) : String(row.visit_date).slice(0, 10),
      summary: normalizeSummary(row.summary),
      // Not on PawPi yet: invite them.
      invite: row.owner_user_id == null,
    });
    const result = await sendEmail({ to, subject, text, html });
    if (result.sent) {
      await sql`
        UPDATE vet_visit_summaries
        SET emailed_at = now(), emailed_to = ${to}, status = 'final', updated_at = now()
        WHERE id = ${id} AND provider_id = ${gate.providerId}
      `;
    }
    console.log(`[visit-summaries] email ${JSON.stringify({ outcome: result.sent ? "sent" : result.reason })}`);
    return Response.json({
      summary: presentForBusiness(await loadBusinessSummary(gate.providerId, id)),
      sent: result.sent,
      reason: result.sent ? undefined : result.reason,
      // A PawPi owner's address stays private: the business sees it redacted.
      to: row.owner_user_id != null ? redactEmail(to) : to,
    });
  } catch (error) {
    console.error(`[visit-summaries] email failed (${error?.name || "Error"})`);
    return Response.json({ error: "Failed to send the email" }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
