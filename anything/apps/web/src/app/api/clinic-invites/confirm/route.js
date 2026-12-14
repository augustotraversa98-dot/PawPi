import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveOrCreateUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { pickLocale, withRateLimit } from "@/app/api/utils/rateLimit";
import { sendEmail } from "@/app/api/utils/email";
import { clinicConfirmEmail } from "@/app/api/utils/email/templates/clinicConfirm";
import {
  clinicInviteAnswer,
  clinicInvitesUnavailable,
  hashConfirmCode,
  inviteKeyHash,
  isMissingClinicInvites,
  newConfirmCode,
} from "@/app/api/utils/clinicInvites";

// POST /api/clinic-invites/confirm { token | code } — email 6 digits to the address the clinic has on file, so that
// somebody who joined with another email (or got a forwarded invitation) proves the mailbox is theirs.
async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const userId = await resolveOrCreateUserId(session);
    if (!userId) return Response.json({ error: "User profile not found" }, { status: 404 });

    const hash = inviteKeyHash(await request.json().catch(() => null));
    if (!hash) return clinicInviteAnswer({ result: "invalid" });
    const digits = newConfirmCode();
    const [{ started }] = await withSavepoint(
      () => sql`SELECT app_clinic_invite_confirm_start(${hash}, ${hashConfirmCode(hash, digits)}) AS started`,
    );
    if (started.result !== "ok") return clinicInviteAnswer(started);

    const { sent } = await sendEmail({
      to: started.email,
      noReply: true,
      ...clinicConfirmEmail({ lang: pickLocale(request, null), digits, clinicName: started.clinic_name }),
    });
    if (!sent) {
      return Response.json(
        { error: "The email could not be sent. Try again.", code: "clinic_invite_not_sent" },
        { status: 502 },
      );
    }
    return Response.json({ sent: true });
  } catch (error) {
    if (isMissingClinicInvites(error)) return clinicInvitesUnavailable();
    console.error("[POST /api/clinic-invites/confirm] Error:", error.message);
    return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(withRateLimit("clinic_invite_confirm", POST));
export { wrappedPOST as POST };
