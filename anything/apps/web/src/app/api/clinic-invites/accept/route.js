import { auth } from "@/auth";
import { resolveOrCreateUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { pickLocale, withRateLimit } from "@/app/api/utils/rateLimit";
import {
  acceptClinicInvite,
  clinicInviteAnswer,
  clinicInvitesUnavailable,
  hashConfirmCode,
  inviteKeyHash,
  isMissingClinicInvites,
} from "@/app/api/utils/clinicInvites";

// POST /api/clinic-invites/accept { token | code, choices?, confirm? } — the owner accepts: each pet of the invitation
// becomes a pet of theirs (a new one, or the one they say it is), and the clinic's history is copied into its record.
//   choices  { "<patient id>": "new" | "skip" | <id of a pet of mine> }; needed only for a pet whose name I already have
//   confirm  when the account's email is not the one the clinic has: the 6 digits we emailed or, for an invitation sent
//            by WhatsApp, the last 4 of that phone
//
// Nothing new is shared with the clinic here. "Keep sharing?" is asked afterwards and goes through
// POST /api/care-access/grants like any other share.
async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const userId = await resolveOrCreateUserId(session);
    if (!userId) return Response.json({ error: "User profile not found" }, { status: 404 });

    const body = (await request.json().catch(() => null)) ?? {};
    const hash = inviteKeyHash(body);
    if (!hash) return clinicInviteAnswer({ result: "invalid" });
    const choices = body.choices && typeof body.choices === "object" && !Array.isArray(body.choices) ? body.choices : {};
    const confirm = body.confirm == null ? null : hashConfirmCode(hash, String(body.confirm));
    if (body.confirm != null && !confirm) return clinicInviteAnswer({ result: "confirm_wrong" });

    const outcome = await acceptClinicInvite({
      hash,
      userId,
      choices,
      confirmHash: confirm,
      lang: pickLocale(request, null),
    });
    if (outcome.result !== "ok") return clinicInviteAnswer(outcome);
    return Response.json({
      ok: true,
      provider_id: outcome.provider_id,
      clinic_name: outcome.clinic_name,
      pets: outcome.linked.map((p) => ({
        pet_id: p.pet_id,
        name: p.pet_name,
        created: p.created,
        added: p.added,
        merged: p.merged,
      })),
    });
  } catch (error) {
    if (isMissingClinicInvites(error)) return clinicInvitesUnavailable();
    console.error("[POST /api/clinic-invites/accept] Error:", error.message);
    return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(withRateLimit("clinic_invite_accept", POST));
export { wrappedPOST as POST };
