import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { withRateLimit } from "@/app/api/utils/rateLimit";
import {
  clinicInviteAnswer,
  clinicInvitesUnavailable,
  inviteKeyHash,
  isMissingClinicInvites,
} from "@/app/api/utils/clinicInvites";

// POST /api/clinic-invites/decline { token | code } — "this isn't my pet". Needs no account: whoever holds the link is
// who the clinic wrote to. The invitation stops working and the clinic's client list shows why.
async function POST(request) {
  try {
    const hash = inviteKeyHash(await request.json().catch(() => null));
    if (!hash) return clinicInviteAnswer({ result: "invalid" });
    const [{ declined }] = await withSavepoint(() => sql`SELECT app_clinic_invite_decline(${hash}) AS declined`);
    return declined.result === "ok" ? Response.json({ ok: true }) : clinicInviteAnswer(declined);
  } catch (error) {
    if (isMissingClinicInvites(error)) return clinicInvitesUnavailable();
    console.error("[POST /api/clinic-invites/decline] Error:", error.message);
    return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(withRateLimit("clinic_invite_decline", POST));
export { wrappedPOST as POST };
