import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveOrCreateUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import {
  clinicInviteAnswer,
  clinicInvitesUnavailable,
  inviteKeyHash,
  isMissingClinicInvites,
} from "@/app/api/utils/clinicInvites";

// POST /api/clinic-invites/preview { token | code } — what an invitation is, before accepting it: the clinic, who sent
// it and the pets' names. No history and no owner data. Works signed out (the landing page); signed in, it also says
// which pets of the caller have the same name and whether the mailbox must be confirmed.
// POST so the secret travels in the body, never in a URL.
async function POST(request) {
  try {
    const session = await auth();
    // Somebody who signed up a moment ago has no profile yet; without one, the answer could not say whether their
    // mailbox must be confirmed.
    const userId = session?.user?.id ? await resolveOrCreateUserId(session) : null;
    const limited = await enforceRateLimit("clinic_invite_open", request, { userId });
    if (limited) return limited;

    const hash = inviteKeyHash(await request.json().catch(() => null));
    if (!hash) return clinicInviteAnswer({ result: "invalid" });
    const [{ invite }] = await withSavepoint(() => sql`SELECT app_clinic_invite_preview(${hash}) AS invite`);
    if (invite.result !== "ok") return clinicInviteAnswer(invite);
    const { result, ...shown } = invite;
    return Response.json({ invite: shown }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (isMissingClinicInvites(error)) return clinicInvitesUnavailable();
    console.error("[POST /api/clinic-invites/preview] Error:", error.message);
    return Response.json({ error: "Failed to open the invitation" }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
